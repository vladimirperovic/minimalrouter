import { useRef, useState } from "react";
import type { DNSRiskAlert, DNSRiskException, DNSRiskPage } from "../api-types";
import { count, moment } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { Choice, Notice, PageLink, Section, State } from "../horizon/ui";
import { apiFetch, responseError } from "../lib/api";
import { confirmAction } from "../lib/confirmAction";
import { riskCoverage, useDNSRisk } from "../lib/dnsRisk";
import { knownDevices } from "../lib/knownDevices";
import { useResource } from "../lib/useResource";
import DeviceLink from "./DeviceLink";
import TablePager from "./TablePager";

const SIZE = 10;
const categories: Record<string, string> = { adult: "Adult", phishing: "Phishing", malware: "Malware", fraud: "Fraud", gambling: "Gambling" };
const named = (category: string) => categories[category] ?? category;
const isPage = (value: unknown): value is DNSRiskPage => Array.isArray((value as DNSRiskPage | null)?.alerts) && Number.isFinite((value as DNSRiskPage).total);
const isExceptions = (value: unknown): value is { exceptions: DNSRiskException[] } => Array.isArray((value as { exceptions?: unknown } | null)?.exceptions);
const when = (epoch: number) => moment(epoch * 1000);

/** Sends changes to the alerts one after the other, then reads everything about them again. */
function useAlertChange() {
  const { tell, setError, locked } = useRouter();
  const { refresh } = useDNSRisk();
  const [working, setWorking] = useState(false);
  async function change(requests: Array<[method: "POST" | "DELETE", path: string]>, done: string) {
    setWorking(true);
    try {
      for (const [method, path] of requests) {
        const response = await apiFetch(`/api/v1/dns-activity/alerts/${path}`, { method });
        if (!response.ok) throw new Error(await responseError(response, "The change could not be saved."));
      }
      tell(done);
    } catch (e) { setError(e instanceof Error ? e.message : "The change could not be saved."); }
    finally { setWorking(false); refresh(); }
  }
  return { change, busy: working || locked };
}

/** Lookups of names that stand on a public list of risky sites, newest first. */
export function Alerts() {
  const { config, leases } = useRouter();
  const { summary, error: statusError, refresh, revision } = useDNSRisk();
  const { change, busy } = useAlertChange();
  const heading = useRef<HTMLHeadingElement>(null);
  const [view, setView] = useState<"new" | "all">("new");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(0);
  const enabled = Boolean(summary?.available && summary.enabled);
  const { data, error, loading } = useResource(`/api/v1/dns-activity/alerts?${new URLSearchParams({ view, category, offset: String(page * SIZE), limit: String(SIZE) })}`, isPage,
    { enabled, interval: 60_000, keep: true, refresh: `${revision}:${summary?.last_checked_at}` });
  const names = knownDevices(config, leases), total = data?.total ?? 0, pages = Math.ceil(total / SIZE);
  // The last alert of the last page was reviewed or has expired.
  if (data && !loading && page > 0 && page >= pages) setPage(Math.max(0, pages - 1));

  const waiting = (alert: DNSRiskAlert) => !alert.acknowledged_at && !alert.ignored;
  const open = data?.alerts.filter(waiting) ?? [], news = summary?.new_count ?? 0;
  const skipped = (summary?.dropped_lookups ?? 0) + (summary?.collection.dropped_lookups ?? 0), removed = summary?.removed_alerts ?? 0;
  // The row that was just handled is gone, so the reader continues from the title.
  const settle = async (requests: Array<["POST", string]>, done: string) => { await change(requests, done); heading.current?.focus({ preventScroll: true }); };
  async function ignore(alert: DNSRiskAlert) {
    if (await confirmAction(`No new alert will be raised for ${alert.domain} on the ${named(alert.category)} list. This neither allows nor blocks the name.`, { title: "Ignore this name?", confirmLabel: "Ignore" }))
      void settle([["POST", `${alert.id}/ignore`]], `${alert.domain} is ignored from now on. You can undo this under Ignored names.`);
  }
  const problem = statusError || (enabled ? error : "");

  return <Section icon="bell" id="dns-alerts" headingRef={heading} title={news > 0 ? count(news, "new alert") : "Alerts"} busy={loading && Boolean(data)}
    lead={<>Names from public lists of risky sites that something on this network looked up. Apps, adverts and background traffic do that too, so a match does not prove someone visited the site. Nothing is blocked here, that is up to <PageLink to="dns-filter">DNS Filter</PageLink>.</>}
    action={enabled && <><Choice label="Alerts to show" items={[["new", "New"], ["all", "All"]]} value={view} onChange={next => { setView(next); setPage(0); }} />
      <div className="hz-toolbar"><select aria-label="Alert category" value={category} onChange={event => { setCategory(event.target.value); setPage(0); }}><option value="">Every list</option>{Object.entries(categories).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></div></>}>
    {problem && <Notice tone="bad" title="The alerts are unavailable" action={<button type="button" className="button secondary small" onClick={refresh}>Retry</button>}>{problem} No conclusion can be drawn from that.</Notice>}
    {summary && !summary.available && <Notice tone="warning">Names are not checked right now. No conclusion can be drawn from missing alerts.</Notice>}
    {enabled && riskCoverage(summary) !== "Monitoring" && <Notice tone="warning" title="Coverage is incomplete.">{summary?.error || summary?.collection.error || "The collection or one of the lists is unavailable, old or still loading."} No alert does not mean that the traffic is safe.</Notice>}
    {!summary && !statusError && <p className="hz-empty" role="status">Loading alerts.</p>}
    {enabled && !data && !error && <p className="hz-empty" role="status">Loading alerts.</p>}
    {enabled && data && (data.alerts.length === 0
      ? <p className="hz-empty">{view === "new" ? `No new alerts${category ? " from this list" : ""}.` : `No alerts${category ? " from this list" : ""} in the history that is kept.`} Only lookups made after the lists were loaded can be checked.</p>
      : <ul className="hz-rows" aria-label="DNS alerts">{data.alerts.map(alert => {
        const name = names.get(alert.last_address);
        return <li key={alert.id}><div>
          <span className="hz-name"><strong>{alert.domain}</strong><State tone={alert.severity === "high" ? "bad" : "warning"}>{named(alert.category)}{alert.severity === "high" && ", high risk"}</State></span>
          <small>{count(alert.lookups, "lookup")}, {alert.first_seen === alert.last_seen ? when(alert.last_seen) : `${when(alert.first_seen)} to ${when(alert.last_seen)}`}</small>
          <small>Last from <DeviceLink address={alert.last_address}>{alert.last_address}</DeviceLink>{name && `, now ${name}`}</small></div>
          <div className="hz-row-actions">
            {alert.ignored ? <State tone="off">Ignored</State> : <button type="button" className="button quiet small" disabled={busy} aria-label={`Ignore ${alert.domain}`} onClick={() => void ignore(alert)}>Ignore</button>}
            {alert.acknowledged_at > 0 ? <State tone="good">Reviewed</State> : !alert.ignored && <button type="button" className="button secondary small" disabled={busy} aria-label={`Mark reviewed: ${alert.domain}`} onClick={() => void settle([["POST", `${alert.id}/acknowledge`]], `${alert.domain} is reviewed. A lookup on another day raises a new alert.`)}>Mark reviewed</button>}
          </div></li>;
      })}</ul>)}
    {open.length > 1 && <button type="button" className="hz-link" disabled={busy} onClick={() => void settle(open.map(alert => ["POST", `${alert.id}/acknowledge`]), `${count(open.length, "alert")} reviewed.`)}>Mark all {open.length} on this page as reviewed</button>}
    {data && <TablePager label="Alert pages" heading={heading} pager={{ current: page, pages, setPage, start: page * SIZE, end: Math.min((page + 1) * SIZE, total), total }} />}
    {enabled && <p className="hz-hint">One alert stands for a name, a list and a UTC day, for all devices together. An address may belong to another device by now. Alerts are kept as long as the history, at most 10,000 of them.
      {skipped > 0 && ` ${count(skipped, "lookup")} could not be fully checked since the service started or the history was deleted.`}{removed > 0 && ` The oldest ${count(removed, "alert")} had to make room.`}</p>}
  </Section>;
}

/** The public lists the lookups are compared with, on the router itself. */
export function CategoryLists() {
  const { summary } = useDNSRisk();
  const { change, busy } = useAlertChange();
  if (!summary?.available) return null;
  const updating = summary.sources.some(source => source.updating);

  return <Section icon="protection" span={6} id="dns-risk-lists" title="Lists behind the alerts" lead={<><p>Public lists by the Block List Project, renewed once a day while recording is on. Names are compared on the router and sent nowhere.</p>
    <p>They only raise alerts. What is blocked is up to <PageLink to="dns-filter">DNS Filter</PageLink>.</p></>}
    action={<button type="button" className="button secondary" disabled={busy || !summary.enabled || updating} onClick={() => void change([["POST", "refresh"]], "The lists are being updated. That can take a few minutes.")}>Update lists</button>}>
    <ul className="hz-rows is-tight">{summary.sources.map(source => <li key={source.category}><div><strong>{source.label}</strong>
      <small>{source.entries > 0 ? `${count(source.entries, "name")}, ${source.updated_at ? `checked ${when(source.updated_at)}` : "not checked yet"}` : "Not downloaded yet"}</small>
      {source.error && <small className="hz-changed">{source.error}</small>}</div>
      <div className="hz-row-actions"><State tone={source.updating ? "neutral" : !summary.enabled || source.entries === 0 ? "off" : source.stale || source.error ? "warning" : "good"}>{source.updating ? "Updating" : !summary.enabled ? "Not in use" : source.entries === 0 ? "Not loaded" : source.stale ? "Old" : "In use"}</State>
        <a className="hz-link" href={source.url} target="_blank" rel="noreferrer" aria-label={`Source of the list ${source.label}`}>Source</a></div></li>)}</ul>
    {!summary.enabled && <p className="hz-hint">The lists are used and renewed only while recording is on.</p>}
  </Section>;
}

/** Names for which no alert is raised. */
export function IgnoredNames() {
  const { summary, revision } = useDNSRisk();
  const { change, busy } = useAlertChange();
  const { data, error } = useResource("/api/v1/dns-activity/alerts/exceptions", isExceptions, { enabled: Boolean(summary?.available), interval: 60_000, refresh: String(revision) });
  if (!summary?.available) return null;

  return <Section icon="hidden" span={6} id="dns-ignored" title="Ignored names" lead="No alert is raised for these. That changes nothing about blocking, and they stay when the history is deleted.">
    {error ? <Notice tone="bad">The ignored names are unavailable.</Notice> : !data ? <p className="hz-empty" role="status">Loading.</p>
      : data.exceptions.length === 0 ? <p className="hz-empty">Nothing is ignored. Use Ignore next to an alert that is a false alarm.</p>
        : <ul className={`hz-rows is-tight ${data.exceptions.length > 6 ? "is-scrolling" : ""}`} aria-label="Ignored names" tabIndex={data.exceptions.length > 6 ? 0 : undefined}>{data.exceptions.map(entry => <li key={entry.id}><div><strong>{entry.domain}</strong><small>{named(entry.category)} list</small></div>
          <button type="button" className="button quiet small" disabled={busy} aria-label={`Raise alerts for ${entry.domain} again`} onClick={() => void change([["DELETE", `exceptions/${entry.id}`]], `${entry.domain} raises alerts again.`)}>Remove</button></li>)}</ul>}
  </Section>;
}
