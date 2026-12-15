import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch, responseError } from "../lib/api";
import { useVisiblePolling } from "../lib/useVisiblePolling";
import { HistoryBars } from "./TrafficInsightsPanel";
import DeviceLink from "./DeviceLink";
import type { DNSActivity, DNSRecentLookups } from "../api-types";
import DNSRiskPanel from "./DNSRiskPanel";
import { useDNSRisk } from "../lib/dnsRisk";
import "./DNSActivityPanel.css";
import { confirmAction } from "../lib/confirmAction";

// DNS activity is opt-in browsing statistics. routerd stores daily lookup
// counts per address and site. Risk alerts additionally retain matched list
// domains; individual raw lookups remain in the in-memory recent list.

type Props = {
  busy: boolean;
};

type Settings = { available: boolean; enabled: boolean; retention_days: number };

const periods = [["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["30d", "Last 30 days"]] as const;
const retentionChoices = [7, 14, 30, 60, 90];
const categoryLabels: Record<string, string> = {
  adult: "Adult", youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook",
  roblox: "Roblox", epic: "Epic Games", twitch: "Twitch", steam: "Steam", wiki: "Wikipedia",
};

function categoryLabel(category?: string) {
  return category ? categoryLabels[category] ?? category : "";
}

function count(value: number) {
  return value.toLocaleString();
}

function seen(epoch: number) {
  return epoch > 0 ? new Date(epoch * 1000).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
}

function RetentionControl({ days, disabled, onSave }: {
  days: number; disabled: boolean; onSave: (days: number) => Promise<boolean>;
}) {
  const [custom, setCustom] = useState(false);
  if (custom) return (
    <form className="dns-activity-actions" onSubmit={async event => {
      event.preventDefault();
      const value = Number(new FormData(event.currentTarget).get("days"));
      if (value === days || await onSave(value)) setCustom(false);
    }}>
      <label className="insights-period"><span>Days to keep</span>
        <input type="number" name="days" defaultValue={days} required min="1" max="90" disabled={disabled} autoFocus />
      </label>
      <button type="submit" className="button primary small" disabled={disabled}>Save retention</button>
      <button type="button" className="button secondary small" disabled={disabled} onClick={() => setCustom(false)}>Cancel</button>
    </form>
  );
  const choices = retentionChoices.includes(days) ? retentionChoices : [...retentionChoices, days].sort((a, b) => a - b);
  return (
    <label className="insights-period"><span className="sr-only">Retention</span>
      <select disabled={disabled} value={days} onChange={event => {
        if (event.target.value === "custom") setCustom(true);
        else void onSave(Number(event.target.value));
      }}>
        {choices.map(value => <option key={value} value={value}>Keep {value} {value === 1 ? "day" : "days"}</option>)}
        <option value="custom">Custom (1–90 days)…</option>
      </select>
    </label>
  );
}

export default function DNSActivityPanel({ busy }: Props) {
  const risk = useDNSRisk();
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const enabled = Boolean(settings?.available && settings.enabled);
  const retention = settings?.retention_days || 30;
  const [period, setPeriod] = useState("today");
  const [device, setDevice] = useState("");
  const [search, setSearch] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [deviceOptions, setDeviceOptions] = useState<DNSActivity["devices"]>([]);
  const [reload, setReload] = useState(0);
  const [data, setData] = useState<DNSActivity | null>(null);
  const [recent, setRecent] = useState<DNSRecentLookups | null>(null);
  const [error, setError] = useState("");
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState("");
  const [recentUnavailable, setRecentUnavailable] = useState(false);
  const [activityError, setActivityError] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const editing = saving || clearing;
  const locked = busy || editing || Boolean(settingsError);

  const resetHistory = useCallback(() => {
    setData(null);
    setRecent(null);
    setDeviceOptions([]);
    setDevice("");
    setSearch("");
    setSearchQuery("");
    setRecentUnavailable(false);
    setActivityError("");
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearchQuery(search), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const query = useMemo(() => {
    const params = new URLSearchParams({ period });
    if (device) params.set("device", device);
    if (searchQuery) params.set("q", searchQuery);
    return params.toString();
  }, [period, device, searchQuery]);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const summary = await apiFetch(`/api/v1/dns-activity?${query}`, { signal });
      if (!summary.ok) throw new Error(await responseError(summary, "DNS activity is unavailable"));
      const body = await summary.json() as DNSActivity;
      if (!body?.available || !body.enabled) throw new Error("DNS activity is unavailable");
      if (!Array.isArray(body.sites) || !Array.isArray(body.points) || !Array.isArray(body.devices)
        || !Array.isArray(body.flagged) || !Number.isFinite(body.total_lookups) || !Number.isFinite(body.site_count)) {
        throw new Error("DNS activity data is incomplete");
      }
      if (signal.aborted) return;
      setData(body);
      if (!device) setDeviceOptions(body.devices);
      setActivityError("");
    } catch (e) {
      if (signal.aborted) return;
      setData(null);
      setActivityError(e instanceof Error ? e.message : "DNS activity is unavailable");
    }
  }, [query, device]);
  useVisiblePolling(load, 60000, enabled && !editing, `${query}:${reload}`);

  const loadRecent = useCallback(async (signal: AbortSignal) => {
    const params = new URLSearchParams({ limit: "25" });
    if (device) params.set("device", device);
    try {
      const response = await apiFetch(`/api/v1/dns-activity/recent?${params}`, { signal });
      const body = response.ok ? await response.json() as DNSRecentLookups : null;
      if (signal.aborted) return;
      if (!body?.available || !body.enabled || !Array.isArray(body.entries)) throw new Error("Recent lookups unavailable");
      setRecent(body);
      setRecentUnavailable(false);
    } catch {
      if (signal.aborted) return;
      setRecent(null);
      setRecentUnavailable(true);
    }
  }, [device]);
  useVisiblePolling(loadRecent, 60000, enabled && !editing, String(reload));

  const loadSettings = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/dns-activity/settings", { signal });
      if (!response.ok) throw new Error(await responseError(response, "DNS activity settings are unavailable"));
      const body = await response.json() as Settings;
      if (signal.aborted) return;
      if (typeof body?.available !== "boolean" || typeof body.enabled !== "boolean" || !Number.isInteger(body.retention_days)) {
        throw new Error("DNS activity settings are unavailable");
      }
      if (!body.available || !body.enabled) resetHistory();
      setSettings(body);
      setSettingsError("");
    } catch (e) {
      if (!signal.aborted) setSettingsError(e instanceof Error ? e.message : "DNS activity settings are unavailable");
    }
  }, [resetHistory]);
  useVisiblePolling(loadSettings, 60000, !saving);

  const saveSettings = async (next: Settings, success: string) => {
    setSaving(true);
    try {
      const response = await apiFetch("/api/v1/dns-activity/settings", { method: "PUT", body: JSON.stringify({ enabled: next.enabled, retention_days: next.retention_days }) });
      if (!response.ok) throw new Error(await responseError(response, "DNS activity settings could not be saved"));
      const saved = await response.json() as Settings;
      if (!saved?.available || saved.enabled !== next.enabled || saved.retention_days !== next.retention_days) {
        throw new Error("The router did not confirm these DNS activity settings.");
      }
      setSettings(saved);
      if (!saved.enabled) resetHistory();
      else { setData(null); setRecent(null); }
      setError("");
      setNotice(success);
      setReload(value => value + 1);
      risk.refresh();
      return true;
    } catch (e) {
      setNotice("");
      setError(e instanceof Error ? e.message : "DNS activity settings could not be saved");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (next: boolean) => {
    if (!next && !await confirmAction("Stop recording DNS activity? All recorded domain history and risk alerts are deleted. Saved exceptions remain.", { title: "Stop DNS activity recording", confirmLabel: "Stop and delete history", danger: true })) return;
    void saveSettings({ available: true, enabled: next, retention_days: retention }, next ? "DNS activity recording enabled. The first lookups appear within a minute." : "DNS activity recording disabled; history is being deleted.");
  };

  const setRetention = async (days: number) => {
    const duration = `${days} ${days === 1 ? "day" : "days"}`;
    if (days < retention && !await confirmAction(`Keep only ${duration}? Older domain history is deleted within the hour.`, { title: "Shorten retention", confirmLabel: `Keep ${duration}`, danger: true })) return false;
    return saveSettings({ available: true, enabled, retention_days: days }, `DNS activity is kept for ${duration}.`);
  };

  const clearHistory = async () => {
    if (!await confirmAction("Delete all recorded DNS activity and risk alerts now? Recording continues if enabled; saved exceptions remain.", { title: "Delete DNS activity", confirmLabel: "Delete now", danger: true })) return;
    setClearing(true);
    setNotice("");
    try {
      const response = await apiFetch("/api/v1/dns-activity/clear", { method: "POST" });
      if (!response.ok) throw new Error(await responseError(response, "DNS activity could not be deleted"));
      resetHistory();
      setNotice("DNS activity history deleted.");
      setError("");
      setReload(value => value + 1);
      risk.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "DNS activity could not be deleted");
    } finally {
      setClearing(false);
    }
  };

  const current = enabled && data?.enabled && data.period === period ? data : null;
  const observed = current?.points.some((point) => point.observed) ?? false;
  const labels = current?.points.map((point) => new Date(point.start).toLocaleString([], period === "today" || period === "yesterday"
    ? { hour: "2-digit", minute: "2-digit", timeZone: "UTC", hour12: false }
    : { day: "numeric", month: "short", timeZone: "UTC" })) ?? [];
  const flaggedByCategory = useMemo(() => {
    const groups = new Map<string, DNSActivity["flagged"]>();
    for (const item of current?.flagged ?? []) {
      const key = item.category || "other";
      const group = groups.get(key);
      if (group) group.push(item);
      else groups.set(key, [item]);
    }
    return [...groups.entries()].sort(([a], [b]) => (a === "adult" ? -1 : b === "adult" ? 1 : a.localeCompare(b)));
  }, [current]);
  const topDevices = current?.devices.slice(0, 8) ?? [];
  const deviceTotal = Math.max(1, ...topDevices.map((item) => item.lookups));

  return (
    <section className="dashboard-section" id="dns-activity">
      <div className="dashboard-section-heading has-facts">
        <div className="subpage-hero-head">
          <div>
            <p className="eyebrow">Privacy-sensitive</p>
            <h2>DNS activity</h2>
            <p className="section-copy">Review DNS lookups and risky domains across the network. Daily counts and matched risk domains are stored locally; raw individual lookups stay in memory. Device names are current labels for IP addresses, not proof of who made a request.</p>
          </div>
          <span className={`classic-status-chip ${enabled ? "" : "is-off"}`}>Recording {settingsError || settings?.available === false ? "Unavailable" : !settings ? "Checking" : enabled ? "On" : "Off"}</span>
        </div>
        <dl className="subpage-hero-facts">
          <div><dt>Collection</dt><dd>{settingsError || activityError || settings?.available === false ? "Unavailable" : enabled ? current?.collection?.state || "Checking" : settings ? "Disabled" : "Checking"}<small>dnsmasq query log in RAM</small></dd></div>
          <div><dt>Lookups</dt><dd>{current ? count(current.total_lookups) : "—"}<small>{periods.find(([value]) => value === period)?.[1].toLowerCase()}</small></dd></div>
          <div><dt>Sites</dt><dd>{current ? count(current.site_count) : "—"}<small>grouped domains</small></dd></div>
          <div><dt>Retention</dt><dd>{settings?.available ? `${retention} ${retention === 1 ? "day" : "days"}` : "—"}<small>counts saved every 5 minutes</small></dd></div>
        </dl>
      </div>

      <DNSRiskPanel busy={busy || saving || clearing} />

      <article className="service-inline-control">
        <div>
          <strong>Record domain lookups</strong>
          <p>Stores lookup counts and risk alerts. Turning it off deletes that history. Public category lists download while recording is on.</p>
        </div>
        <label className="checkbox-row"><input checked={enabled} disabled={locked || !settings?.available} onChange={(event) => toggle(event.target.checked)} type="checkbox" /><span>Record DNS activity</span></label>
      </article>

      {notice && <div className="dashboard-callout" role="status"><p>{notice}</p></div>}
      {settings && !settings.available && (
        <div className="dashboard-callout"><strong>DNS activity is unavailable.</strong><p>The local statistics store could not be opened, so nothing is recorded.</p></div>
      )}
      {(settingsError || error) && <div className="dashboard-callout" role="alert"><p>{settingsError || error}</p></div>}

      {enabled && (
        <article className="service-inline-control">
          <div>
            <strong>History</strong>
            <p>Older days are deleted automatically. Lookups from encrypted DNS in the browser, VPNs or mobile data never reach the router.</p>
          </div>
          <div className="dns-activity-actions">
            <RetentionControl days={retention} onSave={setRetention} disabled={locked} />
            <button className="button secondary danger" disabled={locked} onClick={() => void clearHistory()} type="button">{clearing ? "Deleting…" : "Delete history"}</button>
          </div>
        </article>
      )}

      {enabled && (
        <div className="traffic-insights">
          <article className="insights-card insights-primary">
            <header className="insights-heading">
              <div><p className="insights-eyebrow">LOOKUPS OVER TIME</p><h3>{observed && current ? `${count(current.total_lookups)} lookups` : "DNS lookups, over time."}</h3></div>
              <div className="dns-activity-filters">
                <label className="insights-period"><span className="sr-only">Device</span>
                  <select aria-label="Device" value={device} onChange={(event) => { setDevice(event.target.value); setData(null); setRecent(null); setRecentUnavailable(false); }}>
                    <option value="">All devices</option>
                    {device && !deviceOptions.some((item) => item.address === device) && <option value={device}>{device}</option>}
                    {deviceOptions.map((item) => <option key={item.address} value={item.address}>{item.hostname ? `${item.hostname} (${item.address})` : item.address}</option>)}
                  </select>
                </label>
                <label className="insights-period"><span className="sr-only">Period</span>
                  <select value={period} onChange={(event) => { setPeriod(event.target.value); setData(null); }}>
                    {periods.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
              </div>
            </header>
            {activityError ? <p className="insights-empty" role="alert">{activityError}.</p>
              : !current ? <p className="insights-empty">Loading DNS activity…</p>
              : !observed ? <p className="insights-empty">No lookups recorded for this period yet. The first counts appear within a few minutes of enabling recording.</p>
              : null}
            {current && <HistoryBars format={(value) => `${count(value)} lookups`} labels={labels} points={current.points.map((point) => ({ value: point.lookups, observed: point.observed }))} />}
            <p className="insights-note">UTC · lookups counted when collected (every minute) · sites grouped by registrable domain{current?.unitemized_lookups ? ` · ${count(current.unitemized_lookups)} lookups over the storage bound are counted without a site` : ""}{current?.history_started_at ? ` · recording since ${new Date(current.history_started_at).toLocaleString()}` : ""}.</p>
          </article>

          {current && (
            <article className="insights-card dns-activity-flagged">
              <header className="insights-heading"><div><h3>Categorized sites</h3><p>Sites from the device profile service lists, newest first.</p></div></header>
              {flaggedByCategory.length === 0 ? <p className="insights-empty">No categorized sites were looked up in this period.</p> : flaggedByCategory.map(([category, items]) => (
                <div className={`dns-activity-category ${category === "adult" ? "is-sensitive" : ""}`} key={category}>
                  <h4>{categoryLabel(category)} <small>{count(items.reduce((sum, item) => sum + item.lookups, 0))} lookups</small></h4>
                  <ul>
                    {items.map((item) => (
                      <li key={`${item.address}-${item.site}`}>
                        <span>{item.hostname || item.address}<small>{item.hostname ? item.address : ""}</small></span>
                        <code>{item.site}</code>
                        <strong>{count(item.lookups)}</strong>
                        <small>last {seen(item.last_seen)}</small>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </article>
          )}

          {current && (
            <div className="insights-two-columns">
              <article className="insights-card">
                <header className="insights-heading"><div><h3>Most active devices</h3><p>Lookups per device.</p></div></header>
                <div className="insights-ranking">
                  {topDevices.map((item, index) => (
                    <div key={item.address}>
                      <div><span><DeviceLink address={item.address} className="insight-device-link">{item.hostname || item.address}</DeviceLink><small>{item.hostname ? item.address : ""} · {count(item.sites)} sites</small></span><strong>{count(item.lookups)}</strong></div>
                      <progress aria-label={`${item.hostname || item.address} lookups`} className={`insight-color-${index + 1}`} max={deviceTotal} value={item.lookups} />
                    </div>
                  ))}
                  {topDevices.length === 0 && <p className="insights-empty">No device lookups in this period.</p>}
                </div>
              </article>
              <article className="insights-card">
                <header className="insights-heading"><div><h3>Recent lookups</h3><p>Full hostnames, kept in memory only.</p></div></header>
                <ul className="dns-activity-recent">
                  {(recent?.entries ?? []).slice(0, 25).map((entry, index) => (
                    <li className={entry.category === "adult" ? "is-sensitive" : ""} key={`${entry.at}-${entry.address}-${entry.name}-${index}`}>
                      <time dateTime={entry.at}>{new Date(entry.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
                      <span>{entry.hostname || entry.address}</span>
                      <code title={entry.name}>{entry.name}</code>
                      {entry.count > 1 && <small>×{entry.count}</small>}
                    </li>
                  ))}
                    {recentUnavailable && <li className="insights-empty" role="alert">Recent lookups are unavailable.</li>}
                    {!recentUnavailable && !recent && <li className="insights-empty">Loading recent lookups…</li>}
                    {recent?.entries.length === 0 && <li className="insights-empty">No lookups since routerd started.</li>}
                </ul>
              </article>
            </div>
          )}

          {current && (
            <article className="card table-card dns-activity-sites">
              <div className="card-title-row">
                <div><h3>Sites</h3><p>{count(current.site_count)} sites{device ? ` for ${current.devices[0]?.hostname || device}` : ""}, busiest first (top {current.sites.length}).</p></div>
                <input aria-label="Filter sites" className="dns-activity-search" maxLength={64} onChange={(event) => setSearch(event.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ""))} placeholder="Filter sites" type="search" value={search} />
              </div>
              <div className="elegant-table-container traffic-table-scroll" role="region" aria-label="DNS site records" tabIndex={0}>
                <table className="elegant-device-table dns-sites-table">
                  <thead><tr><th>Site</th><th>Category</th><th>Lookups</th><th>Devices</th><th>Last seen</th></tr></thead>
                  <tbody>
                    {current.sites.map((site) => (
                      <tr className={site.category === "adult" ? "is-sensitive" : ""} key={site.site}>
                        <td className="elegant-cell-name"><code>{site.site}</code></td>
                        <td data-label="Category">{categoryLabel(site.category) || "—"}</td>
                        <td className="elegant-cell-data" data-label="Lookups"><strong>{count(site.lookups)}</strong></td>
                        <td className="elegant-cell-data" data-label="Devices">{site.devices}</td>
                        <td className="elegant-cell-data" data-label="Last seen">{seen(site.last_seen)}</td>
                      </tr>
                    ))}
                    {current.sites.length === 0 && <tr><td colSpan={5}>{search ? "No sites match the filter." : "No sites recorded for this period."}</td></tr>}
                  </tbody>
                </table>
              </div>
            </article>
          )}
        </div>
      )}
    </section>
  );
}
