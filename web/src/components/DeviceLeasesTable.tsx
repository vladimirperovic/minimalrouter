import DevicePause from "./DevicePause";
import ReservationDialog from "./ReservationDialog";
import DeviceLink from "./DeviceLink";
import { useCallback, useMemo, useRef, useState } from "react";
import type { AccountingSnapshot, RouterConfig } from "../api-types";
import type { Lease, LeaseStatus } from "../lib/network";
import { addressInLAN } from "../lib/network";
import type { Pause } from "../lib/deviceInventory";
import { useDevicePauses } from "../lib/useDevicePauses";
import TablePager, { useTablePage } from "./TablePager";
import { useReadOnlySession, apiFetch } from "../lib/api";
import { newAddresses, recentDeviceActivity } from "../lib/deviceActivity";
import { useVisiblePolling } from "../lib/useVisiblePolling";
import "./DeviceLeasesTable.css";

type Props = {
  leases: Lease[];
  leaseStatus?: LeaseStatus;
  config: RouterConfig;
};

function formatLastSeen(timestamp?: number, now = Date.now() / 1000) {
  if (!timestamp) return "Previously seen";
  const seconds = Math.max(0, Math.floor(now) - timestamp);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} d ago`;
  return new Date(timestamp * 1000).toLocaleDateString();
}

function pauseLabel(pause: Pause, now: number) {
  if (!pause.until_unix) return "Paused until resumed";
  const remaining = Math.max(0, (pause.until_unix - now) * 1000);
  const minutes = Math.max(1, Math.ceil(remaining / 60000));
  return `Paused · ${minutes} min left`;
}

export default function DeviceLeasesTable({ leases, leaseStatus, config }: Props) {
  const readOnly = useReadOnlySession();
  const heading = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [accounting, setAccounting] = useState<AccountingSnapshot | null>(null);
  const [activityState, setActivityState] = useState<"loading" | "ready" | "unavailable">("loading");
  const [activityNow, setActivityNow] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const enabled = Boolean(config.accounting?.enabled);
  const { pauses, available, busy, change } = useDevicePauses(`${config.revision}:${refresh}`, enabled);
  const [pauseError, setPauseError] = useState("");
  const [reservationTarget, setReservationTarget] = useState<Lease | null>(null);
  const [wakeBusyMac, setWakeBusyMac] = useState<string | null>(null);
  const [wakeNotice, setWakeNotice] = useState("");

  const loadActivity = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/accounting?months=2", { signal });
      if (!response.ok) throw new Error("Activity unavailable");
      const snapshot = (await response.json()) as AccountingSnapshot;
      if (signal.aborted) return;
      const serverTime = Date.parse(snapshot.updated_at);
      if (!Number.isFinite(serverTime) || !Array.isArray(snapshot.months)
        || snapshot.months.some(month => !Array.isArray(month.devices) || month.devices.some(device =>
          typeof device.address !== "string" || (device.hostname != null && typeof device.hostname !== "string")
          || (device.mac != null && typeof device.mac !== "string")))) throw new Error("Activity timestamp unavailable");
      setActivityNow(serverTime / 1000);
      setAccounting(snapshot);
      setActivityState(snapshot.available && snapshot.enabled ? "ready" : "unavailable");
    } catch {
      if (!signal.aborted) {
        setAccounting(null);
        setActivityState("unavailable");
      }
    }
  }, []);
  useVisiblePolling(loadActivity, 30_000, enabled, String(refresh));

  async function updatePause(ip: string, kind: "pause" | "resume", seconds = 0) {
    setPauseError("");
    setWakeNotice("");
    try {
      await change(ip, kind, seconds);
    } catch (error) {
      setPauseError(error instanceof Error ? error.message : "Internet pause could not be changed");
    }
  }

  const wakeDevice = async (mac: string) => {
    setWakeBusyMac(mac);
    setWakeNotice("");
    setPauseError("");
    try {
      const response = await apiFetch("/api/v1/network/wol", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mac }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `Wake-on-LAN failed (${response.status})`);
      }
      setWakeNotice("Wake packet sent. This does not confirm the device is awake.");
    } catch (error) {
      setPauseError(error instanceof Error ? error.message : "Wake-on-LAN failed");
    } finally {
      setWakeBusyMac(null);
    }
  };

  const pauseByIP = useMemo(() => new Map(pauses.map(pause => [pause.ip, pause])), [pauses]);
  const rows = useMemo(() => {
    if (!enabled) return [];
    const added = newAddresses(accounting);
    const leaseByIP = new Map(leases.map(lease => [lease.ip_address, lease]));
    const reserved = config.dhcp.static_leases ?? [];
    const byIP = new Map(reserved.map(item => [item.ip_address, item]));
    const staticMacs = new Set(reserved.map(item => item.mac.toLowerCase()));
    // Only current assignments allow a new pause. A MAC at another address
    // must never transfer presence or a reservation to this IP.
    return recentDeviceActivity(accounting, activityNow).map(device => {
      const ip = device.address;
      const lease = leaseByIP.get(ip);
      const reservation = byIP.get(ip);
      const conflict = Boolean(lease && reservation && lease.mac.toLowerCase() !== reservation.mac.toLowerCase());
      const hostname = lease?.hostname || device.hostname;
      const name = conflict ? hostname : reservation?.hostname || hostname;
      const mac = lease?.mac || reservation?.mac || device.mac;
      return {
        ip_address: ip, hostname: name, mac, conflict, isStatic: !!reservation && !conflict,
        is_new: added.has(ip), last_seen_epoch: device.last_seen_epoch!,
        lease, canReserve: lease && !conflict && !staticMacs.has(lease.mac.toLowerCase()),
        assigned: !conflict && Boolean(lease || reservation),
        searchText: [name || "Unknown device", ip, mac, reservation?.hostname, reservation?.mac].join(" ").toLowerCase(),
      };
    });
  }, [accounting, enabled, leases, config.dhcp.static_leases, activityNow]);
  const term = searchQuery.trim().toLowerCase();
  const filteredRows = useMemo(() => term ? rows.filter(row => row.searchText.includes(term)) : rows, [rows, term]);
  const { visible, pager } = useTablePage(filteredRows);
  function filter(value: string) {
    setSearchQuery(value);
    pager.setPage(0);
  }
  const incomplete = leaseStatus && (!leaseStatus.available || leaseStatus.truncated || leaseStatus.rejected_entries > 0);
  const activityUnavailable = !config.accounting?.enabled || activityState !== "ready";
  const emptyActivity = !config.accounting?.enabled
    ? "Device activity is unavailable while traffic accounting is off."
    : activityState === "loading" ? "Loading device activity…"
    : activityState === "unavailable" ? "Device activity is temporarily unavailable."
    : "No device traffic recorded in the last 10 minutes.";

  return (
    <section className="modern-device-section active-device-section">
      <div className="modern-section-heading">
        <div className="modern-heading-titles">
          <h2 ref={heading} tabIndex={-1}>Active devices</h2>
          <span className="modern-heading-sub">Traffic recorded in the last 10 minutes</span>
        </div>
        <div className="modern-device-tools">
          <div className="modern-search-wrapper">
            <svg className="modern-search-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" /></svg>
            <input type="text" ref={search} aria-label="Search devices by name, IP or MAC" placeholder="Search name, IP or MAC" value={searchQuery} onChange={e => filter(e.target.value)} className="modern-search-input" />
            {searchQuery && <button type="button" className="modern-search-clear" onClick={() => { filter(""); search.current?.focus(); }} aria-label="Clear search">✕</button>}
          </div>
          <span role="status" className="modern-device-count">{activityUnavailable ? enabled && activityState === "loading" ? "Loading…" : "Activity unavailable" : term ? `${filteredRows.length} match${filteredRows.length === 1 ? "" : "es"}` : `${rows.length} active`}</span>
          <DeviceLink className="device-view-all">View all devices <span aria-hidden="true">→</span></DeviceLink>
        </div>
      </div>
      <p className="device-presence-note">Based on routed traffic, sampled every 5 minutes. Last seen is the collection time; quiet or local-only devices may not appear.</p>
      {enabled && (available === false || activityState === "unavailable") && <div className="device-pause-error" role="status">
        {available === false && "Internet pause state unavailable. "}
        <button className="button secondary small" type="button" onClick={() => setRefresh(value => value + 1)}>Retry</button>
      </div>}
      {wakeNotice && <p className="device-pause-error" role="status">{wakeNotice}</p>}
      {pauseError && <div className="device-pause-error" role="alert">{pauseError}</div>}

      <div className="elegant-table-container">
        <table className="elegant-device-table device-lan-table active-device-table" aria-label="Active devices">
          <colgroup><col className="elegant-col-name" /><col className="elegant-col-ip" /><col className="elegant-col-expires" /><col className="elegant-col-actions" /></colgroup>
          <thead><tr><th>Device</th><th>Network address</th><th>Last seen</th><th className="elegant-th-actions">Actions</th></tr></thead>
          <tbody>
            {visible.length === 0 ? (
              <tr><td colSpan={4} className="elegant-empty"><span>{!activityUnavailable && term ? "No devices match your search." : emptyActivity}</span></td></tr>
            ) : visible.map(row => {
              const pause = pauseByIP.get(row.ip_address);
              const canPause = row.assigned && !incomplete && !addressInLAN(row.ip_address, config);
              return (
                <tr className={`${row.lease ? "has-lease" : "is-history"}${pause ? " is-paused" : ""}`} key={row.ip_address}>
                  <td data-label="Device" className="elegant-cell-name">
                    <span className="elegant-device-identity">
                      <DeviceLink className="device-hostname" address={row.ip_address}>{row.hostname || "Unknown device"}</DeviceLink>
                      {row.isStatic && <span className="elegant-badge-static">Static</span>}
                      {row.conflict && <span className="device-activity-badge is-paused">Address conflict</span>}
                      {row.is_new && <span className="device-activity-badge is-new">New IP this month</span>}
                      {pause && <span className="device-activity-badge is-paused">Paused</span>}
                    </span>
                  </td>
                  <td data-label="Network address" className="elegant-cell-ip">{row.ip_address}<small className="active-device-mac" aria-label="MAC address">{row.mac || "Unknown MAC"}</small></td>
                  <td data-label="Last seen" className="elegant-cell-expires">
                    <span className="device-activity-state" title={new Date(row.last_seen_epoch * 1000).toLocaleString()}>
                      {formatLastSeen(row.last_seen_epoch, activityNow)}{pause && <small>{pauseLabel(pause, activityNow)}</small>}
                    </span>
                  </td>
                  <td data-label="Actions" className="elegant-cell-actions">
                    <div className="device-row-actions" role="group" aria-label={`Actions for ${row.hostname || row.ip_address} at ${row.ip_address}`}>
                      {row.mac && row.assigned && <button type="button" disabled={readOnly || !!wakeBusyMac || incomplete} onClick={() => void wakeDevice(row.mac!)} className="device-reserve-button device-action-wake" title="Send a Wake-on-LAN magic packet" aria-label={`Wake ${row.hostname || row.mac}`}>{wakeBusyMac === row.mac ? "Waking…" : "Wake"}</button>}
                      <DevicePause paused={!!pause} disabled={readOnly || busy || available !== true || (!pause && !canPause)}
                        onPause={seconds => updatePause(row.ip_address, "pause", seconds)}
                        onResume={() => updatePause(row.ip_address, "resume")} />
                      {row.canReserve && <button disabled={readOnly || incomplete} type="button" onClick={e => { e.currentTarget.focus(); setReservationTarget({ ...row.lease!, hostname: row.hostname }); }} className="device-reserve-button device-action-reserve" title="Add static DHCP reservation" aria-label={`Reserve IP for ${row.hostname || row.mac}`}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 5v14M5 12h14" /></svg><span>Reserve IP</span></button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <TablePager label="Active device pages" pager={pager} heading={heading} />
      {reservationTarget && <ReservationDialog config={config} leases={leases} device={reservationTarget}
        onClose={() => setReservationTarget(null)} onSaved={() => setRefresh(value => value + 1)} />}
    </section>
  );
}
