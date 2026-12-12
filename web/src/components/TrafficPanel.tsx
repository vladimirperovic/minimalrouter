import { useCallback, useState } from "react";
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

  const [refresh, setRefresh] = useState(0);
  const enabled = Boolean(config.accounting?.enabled);
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/accounting?months=6", { signal });
      if (!response.ok) throw new Error(`Accounting unavailable (${response.status})`);
      const body = await response.json() as AccountingSnapshot;
      if (signal.aborted) return;
      if (!body.available || !body.enabled || !Array.isArray(body.months)) throw new Error("Accounting unavailable");
      setSnapshot(body);
      setUnavailable(false);
    } catch {
      if (signal.aborted) return;
      setSnapshot(null);
      setUnavailable(true);
    }
  }, []);
  useVisiblePolling(load, 30_000, enabled, String(refresh));

  const toggle = async (enabled: boolean) => {
    if (!enabled && !await confirmAction("Disable traffic accounting? Existing per-device history is deleted.", { title: "Disable traffic accounting", confirmLabel: "Disable and delete history", danger: true })) return;
    applyConfig((next) => {
      next.accounting = { ...next.accounting, enabled, retention_months: next.accounting?.retention_months || 13 };
    }, enabled ? "Traffic accounting enabled." : "Traffic accounting disabled.");
  };

  const months = enabled ? snapshot?.months ?? [] : [];
  const active = months.find((month) => month.month === selectedMonth) ?? months[0];
  const activeIndex = months.findIndex((month) => month.month === active?.month);
  const previous = activeIndex >= 0 ? months[activeIndex + 1] : undefined;
  const delta = active && previous && previous.total_bytes > 0
    ? ((active.total_bytes - previous.total_bytes) / previous.total_bytes) * 100
    : null;

  return (
    <section className="dashboard-section" id="traffic">
      <div className="dashboard-section-heading has-facts">
        <div className="subpage-hero-head"><div><p className="eyebrow">Usage</p><h2>Traffic insights</h2><p className="section-copy">See transferred data over time, your busiest devices and their share of the connection. Only byte totals are stored.</p></div><span className={`classic-status-chip ${enabled ? "" : "is-off"}`}>Accounting {enabled ? "On" : "Off"}</span></div>
        <dl className="subpage-hero-facts"><div><dt>Collection</dt><dd>{enabled ? unavailable ? "Unavailable" : "Active" : "Disabled"}</dd><small>local firewall counters</small></div><div><dt>Current period</dt><dd>{active ? monthLabel(active.month) : enabled && !unavailable ? "Collecting" : "—"}</dd><small>calendar month</small></div><div><dt>Total traffic</dt><dd>{active ? formatBytes(active.total_bytes) : "—"}</dd><small>download and upload</small></div><div><dt>Devices</dt><dd>{enabled && !unavailable ? active?.devices.length ?? 0 : "—"}</dd><small>{config.accounting?.retention_months || 13} months retained</small></div></dl>
      </div>

      <TrafficInsightsPanel enabled={enabled} />

      <article className="service-inline-control"><div><strong>Per-device accounting</strong><p>Local byte totals only; destinations, ports and payloads are never retained.</p></div><label className="checkbox-row"><input checked={enabled} disabled={readOnly || busy} onChange={(event) => toggle(event.target.checked)} type="checkbox" /><span>Count traffic per device</span></label></article>

      {enabled && unavailable && (
        <div className="dashboard-callout">
          <strong>Traffic data unavailable.</strong>
          <p>The accounting store could not be read. No usage is shown rather than showing zeroes.</p>
        </div>
      )}

      {enabled && !unavailable && months.length === 0 && (
        <div className="dashboard-callout">
          <strong>Collecting.</strong>
          <p>Counters are read every five minutes. Totals appear after the first collection round following a configuration apply.</p>
        </div>
      )}

      {enabled && active && (
        <>
          {months.length > 1 && (
            <div className="traffic-month-tabs" role="tablist" aria-label="Accounting month">
              {months.map((month) => (
                <button
                  aria-selected={month.month === active.month}
                  className={month.month === active.month ? "is-active" : ""}
                  key={month.month}
                  onClick={() => setSelectedMonth(month.month)}
                  role="tab"
                  type="button"
                >
                  {monthLabel(month.month)}
                </button>
              ))}
            </div>
          )}

          <article className="card table-card traffic-devices">
            <div className="card-title-row">
              <div>
                <h3>{monthLabel(active.month)}</h3>
                <p>{active.devices.length} devices · {formatBytes(active.total_bytes)} total{previous && delta !== null ? <span title={`Previous month: ${formatBytes(previous.total_bytes)}`}> · {delta >= 0 ? "+" : ""}{delta.toFixed(0)}% vs {monthLabel(previous.month)}</span> : ""}</p>
              </div>
              <button className="button secondary small" disabled={busy} onClick={() => setRefresh(value => value + 1)} type="button">Refresh</button>
            </div>
            <div className="elegant-table-container traffic-table-scroll">
              <table className="elegant-device-table traffic-device-table">
                <colgroup><col /><col className="elegant-col-mac" /><col className="elegant-col-data" /><col className="elegant-col-data" /><col className="elegant-col-data" /><col className="elegant-col-w170" /></colgroup>
                <thead>
                  <tr><th>Device</th><th>Address</th><th>Download</th><th>Upload</th><th>Total</th><th>Share</th></tr>
                </thead>
                <tbody>
                  {active.devices.map((device) => {
                    const share = active.total_bytes > 0 ? (device.total_bytes / active.total_bytes) * 100 : 0;
                    return (
                      <tr key={device.address}>
                        <td className="elegant-cell-name">{device.hostname || "Unknown device"}</td>
                        <td className="elegant-cell-ip"><code>{device.address}</code></td>
                        <td className="elegant-cell-data" data-label="Download">{formatBytes(device.rx_bytes)}</td>
                        <td className="elegant-cell-data" data-label="Upload">{formatBytes(device.tx_bytes)}</td>
                        <td className="elegant-cell-data" data-label="Total"><strong className="traffic-total-value">{formatBytes(device.total_bytes)}</strong></td>
                        <td className="traffic-share" data-label="Share">
                          <progress max="100" value={share} />
                          <small>{share.toFixed(1)}%</small>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </article>
        </>
      )}
    </section>
  );
}
