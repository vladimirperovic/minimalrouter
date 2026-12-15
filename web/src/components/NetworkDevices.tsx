import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { RouterConfig, StaticLease } from "../api-types";
import { useReadOnlySession, apiFetch, responseError } from "../lib/api";
import { previewAndApplyConfig, readConfiguration } from "../lib/configuration";
import { assertUnchanged, type DeviceInventory } from "../lib/network";
import { deviceRows, filterDevices, sortDevices, type DeviceRow } from "../lib/deviceInventory";
import { useDevicePauses } from "../lib/useDevicePauses";
import { usageBytes } from "./TrafficInsightsPanel";
import { DeviceNavigation } from "./DeviceLink";
import DevicePause from "./DevicePause";
import { useVisiblePolling } from "../lib/useVisiblePolling";
import ReservationDialog from "./ReservationDialog";
import TablePager, { useTablePage } from "./TablePager";
import "./DeviceLeasesTable.css";

type Edit = {
  original?: StaticLease;
  device?: { mac: string; ip_address: string; hostname?: string };
};

export default function NetworkDevices({ config }: { config: RouterConfig }) {
  const [inventory, setInventory] = useState<DeviceInventory | null>(null);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const navigation = useContext(DeviceNavigation);
  const target = navigation?.address;
  const [lastNavigation, setLastNavigation] = useState(navigation);
  const heading = useRef<HTMLHeadingElement>(null);
  const [search, setSearch] = useState(target ?? "");
  const searchField = useRef<HTMLInputElement>(null);
  const [exactAddress, setExactAddress] = useState(Boolean(target));
  useEffect(() => {
    if (target == null) return;
    // Allow the search dialog to close and restore its previous focus first.
    const frame = requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "start", behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, [target, navigation]);
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("name");
  const [edit, setEdit] = useState<Edit | null>(null);
  const [busy, setBusy] = useState("");
  const locked = useReadOnlySession() || Boolean(busy);
  const refreshKey = `${config.revision}:${refresh}`;
  const { pauses, available: pausesAvailable, change: changePause } = useDevicePauses(refreshKey);
  const poll = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/network/devices", { signal });
      if (!response.ok) throw new Error("Device inventory unavailable");
      const next = await response.json() as DeviceInventory;
      if (signal.aborted) return;
      if (!Array.isArray(next.leases) || !next.lease_status || !next.activity) throw new Error("Invalid inventory");
      setInventory((previous) => ({
        ...next,
        leases: next.lease_status.available
          ? next.leases
          : previous?.leases || [],
      }));
      setError("");
    } catch {
      if (!signal.aborted) setError("Device inventory unavailable. Previously loaded data may be out of date.");
    }
  }, []);
  useVisiblePolling(poll, 30000, true, refreshKey);
  const openEditor = useCallback((trigger: HTMLButtonElement, target: Edit) => {
    trigger.focus();
    setEdit(target);
  }, []);
  const reload = useCallback(() => setRefresh((n) => n + 1), []);
  const reservations = config.dhcp.static_leases;
  const activity = !error && config.accounting?.enabled && inventory?.activity.enabled &&
    inventory.activity.available && Array.isArray(inventory.activity.devices) ? inventory.activity.devices : null;
  const observedAt = Math.floor(Date.parse(inventory?.updated_at ?? "") / 1000);
  const rows = useMemo(() => deviceRows(
    inventory?.leases ?? [], reservations ?? [], pauses, activity ?? [], observedAt,
  ), [inventory?.leases, reservations, pauses, activity, observedAt]);
  const sorted = useMemo(() => sortDevices(rows, sort), [rows, sort]);
  const filtered = useMemo(() => {
    const matches = exactAddress ? sorted.filter(row => row.ip === search) : sorted;
    return filterDevices(matches, filter, search);
  }, [sorted, filter, search, exactAddress]);
  const { visible, pager } = useTablePage(filtered);
  // A new request can target the inventory while LAN is already open.
  if (navigation !== lastNavigation) {
    setLastNavigation(navigation);
    setSearch(target ?? "");
    setExactAddress(Boolean(target));
    setFilter("all");
    pager.setPage(0);
  }
  function clearFilters() {
    setSearch("");
    setExactAddress(false);
    setFilter("all");
    pager.setPage(0);
    searchField.current?.focus();
  }
  const action = useCallback(async (
    row: DeviceRow,
    kind: "wake" | "pause" | "resume",
    seconds = 0,
  ) => {
    setBusy(`${kind}:${row.ip}`);
    setActionError("");
    setNotice("");
    try {
      if (kind === "wake") {
        const response = await apiFetch("/api/v1/network/wol", {
          method: "POST", body: JSON.stringify({ mac: row.mac }),
        });
        if (!response.ok) throw new Error(await responseError(response, "Wake failed"));
      } else await changePause(row.ip, kind, seconds);
      setNotice(
        kind === "wake"
          ? `Wake packet sent to ${row.name}. This does not confirm the device is awake.`
          : kind === "pause"
            ? `Internet paused for ${row.name}.`
            : `Internet resumed for ${row.name}.`,
      );
    } catch (e) {
      setActionError(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusy("");
    }
  }, [changePause]);
  const remove = useCallback(async (original: StaticLease) => {
    setBusy(`remove:${original.id}`);
    setActionError("");
    try {
      const next = await readConfiguration({ cache: "reload" });
      assertUnchanged(
        original,
        next.dhcp.static_leases?.find((item) => item.id === original.id),
      );
      next.dhcp.static_leases = (next.dhcp.static_leases || []).filter(
        (item) => item.id !== original.id,
      );
      const result = await previewAndApplyConfig(next);
      if (!result.cancelled) {
        setNotice(
          "Reservation removed. An existing lease may remain valid until it expires.",
        );
        reload();
      }
    } catch (e) {
      setActionError(
        e instanceof Error ? e.message : "Reservation could not be removed",
      );
    } finally {
      setBusy("");
    }
  }, [reload]);
  const leaseStatus = inventory?.lease_status;
  const observationUnknown =
    Boolean(error) ||
    !leaseStatus?.available ||
    leaseStatus.truncated ||
    leaseStatus.rejected_entries > 0;
  return (
    <article className="net-card net-devices">
      <header className="net-card-head">
        <div>
          <span className="net-kicker">Your local network</span>
          <h3 id="network-devices-title" ref={heading} tabIndex={-1}>Devices & reservations</h3>
          <p>Leases, fixed addresses and recent activity in one place.</p>
        </div>
        <button
          className="button primary"
          disabled={locked}
          onClick={e => openEditor(e.currentTarget, {})}
          type="button"
        >
          Add reservation
        </button>
      </header>
      <div className="net-device-toolbar">
        <label className="net-search">
          <span className="sr-only">Search devices</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="10" cy="10" r="6.5" /><path d="m15 15 6 6" />
          </svg>
          <input
            ref={searchField}
            type="search"
            value={search}
            onChange={(e) => {
              setExactAddress(false);
              setSearch(e.target.value);
              pager.setPage(0);
            }}
            placeholder="Search name, IP or MAC"
          />
        </label>
        <label>
          <span className="sr-only">Filter devices</span>
          <select
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value);
              pager.setPage(0);
            }}
          >
            <option value="all">All devices</option>
            <option value="leased">DHCP leases</option>
            <option value="reserved">Reservations</option>
            <option value="history" disabled={!activity}>History only</option>
            <option value="paused">Internet paused</option>
            <option value="conflict">Address conflicts</option>
            <option value="recent" disabled={!activity || !Number.isFinite(observedAt)}>Traffic in last 10 min</option>
            <option value="new" disabled={!activity}>New IPs this month</option>
          </select>
        </label>
        <label>
          <span className="sr-only">Sort devices</span>
          <select value={sort} onChange={(e) => { setSort(e.target.value); pager.setPage(0); }}>
            <option value="name">Name</option>
            <option value="ip">IP address</option>
            <option value="seen" disabled={!activity}>Last activity</option>
            <option value="traffic" disabled={!activity}>Monthly traffic</option>
          </select>
        </label>
        <button
          className="button secondary"
          onClick={reload}
          type="button"
        >
          Refresh
        </button>
      </div>
      {(search || filter !== "all") && (
        <div className="net-filter-summary">
          <span role="status">{filtered.length} of {rows.length} devices{exactAddress ? " · Exact IP" : ""}</span>
          <button type="button" onClick={clearFilters}>Clear filters</button>
        </div>
      )}
      {(error || observationUnknown) && (
        <p className={error || inventory ? "net-notice is-warning" : "net-notice"} role="status">
          {error ||
            (inventory
              ? "Lease observation is unavailable or incomplete. Counts do not represent the full network."
              : "Loading device inventory…")}
        </p>
      )}
      {config.accounting?.enabled && inventory && !activity && !error && (
        <p className="net-notice is-warning" role="status">
          Traffic data unavailable. Refresh to check usage and activity again.
        </p>
      )}
      {activity && inventory?.activity.truncated && (
        <p className="net-notice is-warning" role="status">
          Recent traffic is shown for the {inventory.activity.devices.length} most recently active devices. Other devices may be missing from this list.
        </p>
      )}
      {pausesAvailable === false && (
        <p className="net-notice" role="status">
          Internet pause state unavailable; refresh before changing it.
        </p>
      )}
      {actionError && (
        <p className="net-notice is-error" role="alert">
          {actionError}
        </p>
      )}
      {notice && (
        <p className="net-notice" role="status">
          {notice}
        </p>
      )}
      <div className="net-device-list">
        {filtered.length > 0 && (
          <div className="net-device-columns" aria-hidden="true">
            <span>Device</span><span>Status &amp; activity</span><span>Actions</span>
          </div>
        )}
        {visible.map(row => (
          <DeviceEntry
            key={row.ip}
            row={row}
            busy={busy}
            locked={locked}
            observationUnknown={observationUnknown}
            pausesAvailable={pausesAvailable === true}
            openEditor={openEditor}
            action={action}
            remove={remove}
          />
        ))}
        {filtered.length === 0 && (
          <p className="net-empty">
            {error || observationUnknown
              ? "Device data is incomplete. Refresh to check again."
              : !activity && ["new", "recent", "history"].includes(filter)
                ? "Traffic data unavailable. Choose another filter or check accounting in Traffic."
                : search || filter !== "all"
                  ? "No devices match these filters."
                  : "No leases, reservations or recent traffic observed."}
          </p>
        )}
      </div>
      <footer className="net-device-footer">
        <span>
          {filtered.length} matching {filtered.length === 1 ? "device" : "devices"} ·{" "}
          {leaseStatus?.collected_at
            ? `Observed ${new Date(leaseStatus.collected_at).toLocaleTimeString()}`
            : "Observation time unavailable"}
          <small>
            A lease is not proof a device is online. Traffic history requires
            accounting.
          </small>
        </span>
      </footer>
      <TablePager label="Device inventory pages" pager={pager} heading={heading} />
      {edit && (
        <ReservationDialog
          config={config}
          leases={inventory?.leases || []}
          {...edit}
          onClose={() => setEdit(null)}
          onSaved={reload}
        />
      )}
    </article>
  );
}

type EntryProps = {
  row: DeviceRow;
  busy: string;
  locked: boolean;
  observationUnknown: boolean;
  pausesAvailable: boolean;
  openEditor: (trigger: HTMLButtonElement, target: Edit) => void;
  action: (row: DeviceRow, kind: "wake" | "pause" | "resume", seconds?: number) => Promise<void>;
  remove: (reservation: StaticLease) => Promise<void>;
};

// Typing in the search box often leaves most of the visible rows unchanged.
const DeviceEntry = memo(function DeviceEntry({
  row, busy, locked, observationUnknown, pausesAvailable, openEditor, action, remove,
}: EntryProps) {
  const pause = row.pause;
  const canPause = !locked && pausesAvailable && !observationUnknown && !row.conflict && Boolean(row.lease || row.reservation);
  return (
    <div className="net-device-row" role="group" aria-label={`${row.name} · ${row.ip}`}>
      <div className="net-device-identity">
        <span className="net-device-symbol" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          >
            <rect x="3" y="4" width="18" height="13" rx="2" />
            <path d="M8 21h8m-4-4v4" />
          </svg>
        </span>
        <div>
          <strong>{row.name}</strong>
          <CopyAddress label="IP" value={row.ip} />
          {row.mac ? <CopyAddress key={row.mac} label="MAC" value={row.mac} /> : <small>MAC not observed</small>}
        </div>
      </div>
      <div className="net-device-state">
        <div className="net-tags">
          {row.conflict && (
            <span className="is-paused">Address conflict</span>
          )}
          {row.reservation && <span>Reserved</span>}
          {row.lease && (
            <span>
              {observationUnknown
                ? "Previously observed lease"
                : "DHCP lease"}
            </span>
          )}
          {!row.lease && !row.reservation && row.lastSeen && <span>History</span>}
          {row.isNew && <span>New IP this month</span>}
          {row.recent && <span className="is-recent" title="Traffic in last 10 min">Recent</span>}
          {pause && <span className="is-paused">Internet paused</span>}
        </div>
        {row.lease ? (
          <small>
            {row.lease.expires_at
              ? `Lease expires ${new Date(row.lease.expires_at * 1000).toLocaleString()}`
              : "Lease has no expiry"}
          </small>
        ) : (
          <small>{observationUnknown ? "Lease status unknown" : row.lastSeen && !row.reservation ? "No current lease" : "No current DHCP lease"}</small>
        )}
        {row.bytes !== undefined && (
          <small><strong>{usageBytes(row.bytes)}</strong> this month at this IP</small>
        )}
        {row.lastSeen && (
          <small>Traffic sampled at this IP {new Date(row.lastSeen * 1000).toLocaleString()}</small>
        )}
        {row.conflict && (
          <small>Observed lease belongs to {row.lease?.mac}</small>
        )}
        {pause && (
          <small>
            {pause.until_unix
              ? `Paused until ${new Date(pause.until_unix * 1000).toLocaleTimeString()}`
              : "Paused until resumed"}
          </small>
        )}
      </div>
      <div className="net-device-actions" role="group" aria-label={`Actions for ${row.name} at ${row.ip}`}>
        {row.mac && !row.conflict && (
          <button
            className="button secondary small net-wake"
            disabled={locked}
            onClick={() => void action(row, "wake")}
            type="button"
          >
            {busy === `wake:${row.ip}` ? "Sending…" : "Wake"}
          </button>
        )}
        {row.reservation ? (
          <>
            <button
              className="button secondary small net-edit"
              disabled={locked}
              onClick={e => openEditor(e.currentTarget, { original: row.reservation })}
              type="button"
            >
              Edit
            </button>
            <button
              className="button secondary small danger net-remove"
              disabled={locked}
              onClick={() => void remove(row.reservation!)}
              type="button"
            >
              Remove
            </button>
          </>
        ) : (
          row.mac && (
            <button
              className="button secondary small net-reserve"
              disabled={locked}
              aria-label={`Reserve IP for ${row.name}`}
              onClick={e =>
                openEditor(e.currentTarget, {
                  device: {
                    mac: row.mac,
                    hostname: row.name,
                    ip_address: row.ip,
                  },
                })
              }
              type="button"
            >
              Reserve IP
            </button>
          )
        )}
        <DevicePause className="button secondary small" paused={!!pause}
          disabled={pause ? locked || !pausesAvailable : !canPause}
          onResume={() => action(row, "resume")}
          onPause={seconds => action(row, "pause", seconds)} />
      </div>
    </div>
  );
});

function CopyAddress({ label, value }: { label: "IP" | "MAC"; value: string }) {
  const address = useRef<HTMLElement>(null);
  const [feedback, setFeedback] = useState("");
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 3000);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback("Copied");
    } catch {
      if (address.current) window.getSelection()?.selectAllChildren(address.current);
      setFeedback("Use the selected address to copy it manually.");
    }
  };
  return (
    <div className="net-device-address">
      <code ref={address}>{value}</code>
      <button
        type="button"
        aria-label={`Copy ${label} ${value}`}
        title={`Copy ${label} address`}
        onClick={() => void copy()}
      >
        <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7">
          <rect x="8" y="8" width="12" height="13" rx="2" />
          <path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v9a1 1 0 0 0 1 1h1" />
        </svg>
      </button>
      {feedback && <small role="status">{feedback}</small>}
    </div>
  );
}
