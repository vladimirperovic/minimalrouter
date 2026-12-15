import { useCallback, useMemo, useRef, useState } from "react";
import DeviceLink from "./DeviceLink";
import TablePager, { useTablePage } from "./TablePager";
import { downloadUsage, sortUsage } from "../lib/monthlyTraffic";
import { useReadOnlySession, apiFetch } from "../lib/api";
import { useVisiblePolling } from "../lib/useVisiblePolling";
import TrafficInsightsPanel, { usageBytes as formatBytes } from "./TrafficInsightsPanel";
import type { AccountingSnapshot, RouterConfig } from "../api-types";
import { confirmAction } from "../lib/confirmAction";

// Per-device traffic is measured by two dynamic nftables sets in the forward
// chain and folded into calendar-month buckets by routerd. Only byte totals per
// LAN address are stored — no destinations, ports or payload — so this answers
// "who used the line this month" without becoming a household traffic log.

type Props = {
  config: RouterConfig;
  busy: boolean;
  applyConfig: (mutate: (next: RouterConfig) => void, success: string) => void;
};

const monthFormat = new Intl.DateTimeFormat([], { month: "long", year: "numeric", timeZone: "UTC" });
function monthLabel(month: string): string {
  const [year, index] = month.split("-").map(Number);
  if (!year || !index) return month;
  return monthFormat.format(Date.UTC(year, index - 1, 1));
}

export default function TrafficPanel({ config, busy, applyConfig }: Props) {
  const readOnly = useReadOnlySession();
  const [snapshot, setSnapshot] = useState<AccountingSnapshot | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState("total");
  const heading = useRef<HTMLHeadingElement>(null);
  const [extended, setExtended] = useState(false);
  const retained = Math.min(config.accounting?.retention_months || 13, 24);
  const limit = extended ? retained : 6;

  const [refresh, setRefresh] = useState(0);
  const enabled = Boolean(config.accounting?.enabled);
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch(`/api/v1/accounting?months=${limit}`, { signal });
      if (!response.ok) throw new Error(`Accounting unavailable (${response.status})`);
      const body = await response.json() as AccountingSnapshot;
      if (signal.aborted) return;
      if (!body.available || !body.enabled || !Array.isArray(body.months)
        || body.months.some(month => !/^\d{4}-(0[1-9]|1[0-2])$/.test(month.month) || !Array.isArray(month.devices)
          || !Number.isFinite(month.total_bytes) || month.devices.some(device =>
            typeof device.address !== "string" || (device.hostname != null && typeof device.hostname !== "string")
            || ![device.rx_bytes, device.tx_bytes, device.total_bytes].every(n => Number.isFinite(n) && n >= 0)))) {
        throw new Error("Accounting unavailable");
      }
      setSnapshot(body);
      setUnavailable(false);
    } catch {
      if (signal.aborted) return;
      setSnapshot(null);
      setUnavailable(true);
    }
  }, [limit]);
  useVisiblePolling(load, 30_000, enabled, String(refresh));

  const toggle = async (enabled: boolean) => {
    if (!enabled && !await confirmAction("Disable traffic accounting? Existing per-device history is deleted.", { title: "Disable traffic accounting", confirmLabel: "Disable and delete history", danger: true })) return;
    applyConfig((next) => {
      next.accounting = { ...next.accounting, enabled, retention_months: next.accounting?.retention_months || 13 };
    }, enabled ? "Traffic accounting enabled." : "Traffic accounting disabled.");
  };

  const months = enabled ? snapshot?.months ?? [] : [];
  const active = months.find((month) => month.month === selectedMonth) ?? months[0];
  const sorted = useMemo(() => active ? sortUsage(active.devices, sort) : [], [active, sort]);
  const devices = useMemo(() => {
    const term = search.trim().toLowerCase();
    return term ? sorted.filter(device => device.address.includes(term) ||
      (device.hostname || "Unknown device").toLowerCase().includes(term)) : sorted;
  }, [sorted, search]);
  const { visible, pager } = useTablePage(devices);
  function selectMonth(month: string) {
    setSelectedMonth(month);
    pager.setPage(0);
  }
  const activeIndex = months.findIndex((month) => month.month === active?.month);
  const previous = activeIndex >= 0 ? months[activeIndex + 1] : undefined;
  const delta = active && previous && previous.total_bytes > 0
    ? ((active.total_bytes - previous.total_bytes) / previous.total_bytes) * 100
    : null;

  return (
    <section className="dashboard-section" id="traffic">
      <div className="dashboard-section-heading has-facts">
        <div className="subpage-hero-head"><div><p className="eyebrow">Usage</p><h2>Traffic insights</h2><p className="section-copy">See transferred data over time, your busiest devices and their share of the connection. Only byte totals are stored.</p></div><span className={`classic-status-chip ${enabled ? "" : "is-off"}`}>Accounting {enabled ? "On" : "Off"}</span></div>
        <dl className="subpage-hero-facts"><div><dt>Collection</dt><dd>{enabled ? unavailable ? "Unavailable" : snapshot ? "Active" : "Loading" : "Disabled"}<small>local firewall counters</small></dd></div><div><dt>Current period</dt><dd>{active ? monthLabel(active.month) : snapshot ? "Collecting" : "—"}<small>calendar month</small></dd></div><div><dt>Total traffic</dt><dd>{active ? formatBytes(active.total_bytes) : "—"}<small>download and upload</small></dd></div><div><dt>Devices</dt><dd>{snapshot ? active?.devices.length ?? 0 : "—"}<small>{config.accounting?.retention_months || 13} months retained</small></dd></div></dl>
      </div>

      <TrafficInsightsPanel enabled={enabled} />

      <article className="service-inline-control"><div><strong>Per-device accounting</strong><p>Local byte totals only; destinations, ports and payloads are never retained.</p></div><label className="checkbox-row"><input checked={enabled} disabled={readOnly || busy} onChange={(event) => toggle(event.target.checked)} type="checkbox" /><span>Count traffic per device</span></label></article>

      {enabled && unavailable && (
        <div className="dashboard-callout" role="status">
          <strong>Traffic data unavailable.</strong>
          <p>The accounting store could not be read.</p>
          <button type="button" className="button secondary" onClick={() => setRefresh(value => value + 1)}>Retry</button>
        </div>
      )}

      {enabled && !unavailable && !snapshot && <p role="status">Loading monthly traffic…</p>}
      {enabled && snapshot && months.length === 0 && (
        <div className="dashboard-callout">
          <strong>Collecting.</strong>
          <p>Counters are read every five minutes. Totals appear after the first collection round following a configuration apply.</p>
        </div>
      )}

      {enabled && active && (
        <>
          {months.length > 1 && (
            <div className="traffic-month-picker">
              <div className="traffic-month-tabs" role="tablist" aria-label="Accounting month">
                {months.map((month, index) => (
                  <button
                    id={`accounting-${month.month}`}
                    aria-controls="monthly-devices"
                    tabIndex={month === active ? 0 : -1}
                    aria-selected={month.month === active.month}
                    className={month.month === active.month ? "is-active" : ""}
                    key={month.month}
                    onClick={() => selectMonth(month.month)}
                    onKeyDown={event => {
                      const next = event.key === "ArrowLeft" ? (index + months.length - 1) % months.length
                        : event.key === "ArrowRight" ? (index + 1) % months.length
                        : event.key === "Home" ? 0 : event.key === "End" ? months.length - 1 : -1;
                      if (next < 0) return;
                      event.preventDefault();
                      selectMonth(months[next].month);
                      document.getElementById(`accounting-${months[next].month}`)?.focus();
                    }}
                    role="tab"
                    type="button"
                  >
                    {monthLabel(month.month)}
                  </button>
                ))}
              </div>
              {retained > 6 && (extended || months.length === 6) && <button type="button" className="button secondary small"
                aria-expanded={extended} onClick={() => { setExtended(!extended); if (extended && activeIndex >= 6) selectMonth(months[0].month); }}>
                {extended ? "Latest 6 months" : "Show older months"}
              </button>}
            </div>
          )}

          <article className="card table-card traffic-devices" id="monthly-devices" role={months.length > 1 ? "tabpanel" : undefined}
            aria-labelledby={months.length > 1 ? `accounting-${active.month}` : undefined}>
            <div className="card-title-row">
              <div>
                <h3 tabIndex={-1} ref={heading}>{monthLabel(active.month)}</h3>
                <p>{active.devices.length} devices · {formatBytes(active.total_bytes)} total{previous && delta !== null ? <span title={`Previous month: ${formatBytes(previous.total_bytes)}`}> · {delta >= 0 ? "+" : ""}{delta.toFixed(0)}% vs {monthLabel(previous.month)}</span> : ""}</p>
              </div>
              <div className="traffic-device-tools">
                <input aria-label="Search monthly traffic" placeholder="Search name or IP" type="search"
                  value={search} onChange={event => { setSearch(event.target.value); pager.setPage(0); }} />
                <select aria-label="Sort monthly traffic" value={sort} onChange={event => { setSort(event.target.value); pager.setPage(0); }}>
                  <option value="total">Total traffic</option>
                  <option value="download">Download</option>
                  <option value="upload">Upload</option>
                  <option value="name">Device name</option>
                </select>
                <button className="button secondary" disabled={busy} onClick={() => setRefresh(value => value + 1)} type="button">Refresh</button>
                <button className="button secondary" type="button" disabled={!devices.length}
                  title="Download all matching device totals for this month" onClick={() => downloadUsage(active.month, devices)}>Export CSV</button>
              </div>
            </div>
            {search.trim() && devices.length > 0 && <p className="traffic-match-count" role="status">{devices.length} of {active.devices.length} devices · Shares use the full month</p>}
            {devices.length === 0 && <p className="traffic-empty" role="status">
              {search ? "No devices match this search." : "No device totals for this month."}
            </p>}
            <div className="elegant-table-container traffic-table-scroll" role="region" aria-label="Monthly traffic records" tabIndex={0}>
              <table className="elegant-device-table traffic-device-table">
                <colgroup><col /><col className="elegant-col-mac" /><col className="elegant-col-data" /><col className="elegant-col-data" /><col className="elegant-col-data" /><col className="elegant-col-w170" /></colgroup>
                <thead>
                  <tr><th>Device</th><th>Address</th><th>Download</th><th>Upload</th><th>Total</th><th>Share</th></tr>
                </thead>
                <tbody>
                  {visible.map((device) => {
                    const share = active.total_bytes > 0 ? (device.total_bytes / active.total_bytes) * 100 : 0;
                    return (
                      <tr key={device.address}>
                        <td className="elegant-cell-name">{device.hostname || "Unknown device"}</td>
                        <td className="elegant-cell-ip"><DeviceLink address={device.address} className="insight-device-link"><code>{device.address}</code></DeviceLink></td>
                        <td className="elegant-cell-data" data-label="Download">{formatBytes(device.rx_bytes)}</td>
                        <td className="elegant-cell-data" data-label="Upload">{formatBytes(device.tx_bytes)}</td>
                        <td className="elegant-cell-data" data-label="Total"><strong className="traffic-total-value">{formatBytes(device.total_bytes)}</strong></td>
                        <td className="traffic-share" data-label="Share">
                          <progress max="100" value={share} aria-label={`Share of monthly traffic for ${device.address}`} />
                          <small>{share.toFixed(1)}%</small>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePager label="Monthly traffic pages" heading={heading} pager={pager} />
          </article>
        </>
      )}
    </section>
  );
}
