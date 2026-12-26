import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { count, day, words } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { Choice, Field, Fold, Icon, Notice, Section, State, Switch } from "../horizon/ui";
import { apiFetch, responseError } from "../lib/api";
import { eventActor, eventText } from "../lib/events";
import { knownDevices } from "../lib/knownDevices";
import { AUDIT_CATEGORIES, auditDetails, auditQuery, downloadLogs, EMPTY_AUDIT_FILTERS, type AuditCategory, type AuditEvent, type AuditFilters, type AuditPage, type StartupDiagnostics } from "../lib/logs";
import { collectAuditHistory } from "../lib/logsExport";
import { useVisiblePolling } from "../lib/useVisiblePolling";
import DeviceLink from "./DeviceLink";

const categories: Record<AuditCategory, string> = { all: "Everything", security: "Access", configuration: "Settings", network: "Network", recovery: "Recovery" };
const moment = (value: string) => new Date(value).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });

function dayName(value: string) {
  const date = new Date(value), today = new Date(), yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  return date.toDateString() === today.toDateString() ? "Today" : date.toDateString() === yesterday.toDateString() ? "Yesterday"
    : date.toLocaleDateString([], { weekday: "long", day: "numeric", month: "long", year: date.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

/** The log of the router, one page at a time. The router searches and counts, not the browser. */
export function useEventLog(paused: boolean, refresh: number) {
  const [limit, setLimit] = useState(20);
  const [filters, setFilters] = useState<AuditFilters>(EMPTY_AUDIT_FILTERS);
  const [search, setSearch] = useState("");
  const [cursors, setCursors] = useState<string[]>([""]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ query: string; page: AuditPage; at: number } | null>(null);
  const cursor = cursors[cursors.length - 1], query = auditQuery(filters, cursor, limit), typing = search !== filters.q;

  useEffect(() => {
    if (search === filters.q) return;
    const timer = window.setTimeout(() => {
      setFilters(current => current.q === search ? current : { ...current, q: search });
      setCursors(current => current.length === 1 ? current : [""]);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [search, filters.q]);

  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setError("");
    try {
      const response = await apiFetch(`/api/v1/audit/events?${query}`, { signal, cache: "no-store" });
      if (!response.ok) throw new Error(response.status === 400 ? await responseError(response, "Check the search and the times.") : `The router did not answer (${response.status}).`);
      const body = await response.json() as AuditPage;
      if (!Array.isArray(body.events)) throw new Error("The router did not send a complete answer.");
      if (!signal.aborted) setResult({ query, page: body, at: Date.now() });
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "The router did not answer.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [query]);
  // Older pages stand still, so that a line does not move away while it is read.
  useVisiblePolling(load, paused || cursor ? 0 : 30_000, !typing, String(refresh));

  return {
    filters, search, query, loading, typing, error, limit,
    resize(size: number) { setLimit(size); setCursors([""]); },
    number: cursors.length, at: result?.at, setSearch,
    /** The page for these filters. While it is on its way the last answer stays in view as `shown`. */
    page: result?.query === query ? result.page : null, shown: result?.page ?? null,
    filter(change: Partial<AuditFilters>) { if (change.q !== undefined) setSearch(change.q); setFilters(current => ({ ...current, ...change })); setCursors([""]); },
    newest: () => setCursors([""]), newer: () => setCursors(current => current.slice(0, -1)), older: (next: string) => setCursors(current => [...current, next]),
  };
}
export type EventLogState = ReturnType<typeof useEventLog>;

function Record({ event, filter }: { event: AuditEvent; filter: EventLogState["filter"] }) {
  const details = auditDetails(event.details);
  return <div className="hz-record">
    <dl><div><dt>Name in the log</dt><dd><code>{event.event_type}</code></dd></div>
      <div><dt>Group</dt><dd>{event.category ? categories[event.category] ?? words(event.category) : "None"}</dd></div>
      <div><dt>From</dt><dd><code>{event.actor}</code></dd></div>
      <div><dt>Time (UTC)</dt><dd>{new Date(event.timestamp).toISOString().replace("T", " ").replace("Z", "")}</dd></div>
      {details.map(([key, value]) => <div key={key}><dt>{words(key)}</dt><dd><code>{value}</code></dd></div>)}</dl>
    <div className="hz-actions"><button type="button" className="button secondary small" onClick={() => filter({ event_type: event.event_type })}>Only events like this</button>
      <button type="button" className="button secondary small" onClick={() => filter({ actor: event.actor })}>Only from {event.actor === "local" ? "this router" : event.actor}</button></div>
  </div>;
}

export function EventLog({ log, paused, setPaused, onRefresh }: { log: EventLogState; paused: boolean; setPaused: (paused: boolean) => void; onRefresh: () => void }) {
  const { config, leases } = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const { filters, page, shown, loading, typing, error, number, filter } = log;
  const names = knownDevices(config, leases), counts = shown?.category_counts;
  const total = counts ? Object.values(counts).reduce((sum, amount) => sum + (amount ?? 0), 0) : undefined;
  const exact = [filters.actor && ["actor", `From ${filters.actor === "local" ? "this router" : filters.actor}`], filters.event_type && ["event_type", filters.event_type],
    filters.since && ["since", `After ${new Date(filters.since).toLocaleString()}`], filters.until && ["until", `Before ${new Date(filters.until).toLocaleString()}`]].filter(Boolean) as Array<[keyof AuditFilters, string]>;
  const filtered = exact.length > 0 || filters.q !== "" || filters.category !== "all", matching = page?.matching_count ?? page?.events.length;
  const events = shown?.events ?? [], waiting = !page && !error;
  const turn = (change: () => void) => { setOpen(null); change(); heading.current?.scrollIntoView({ block: "start" }); };

  return <Section icon="list" id="log-events" title="Events" headingRef={heading} busy={Boolean(shown) && waiting} lead="Sign-ins, changes and what the router did on its own, newest first."
    action={<div className="hz-toolbar"><select aria-label="Events per page" value={log.limit} onChange={event => { setOpen(null); log.resize(Number(event.target.value)); }}>
      {[10, 20, 50, 100].map(size => <option key={size} value={size}>{size} per page</option>)}</select>
      <button type="button" className="button secondary" disabled={loading} onClick={onRefresh}>{loading ? "Refreshing" : "Refresh"}</button></div>}>
    <div className="hz-toolbar">
      <div className="hz-search"><Icon name="search" /><input type="search" aria-label="Search the log" placeholder="Search the whole log" maxLength={256} value={log.search} onChange={event => log.setSearch(event.target.value)} />
        {log.search && <button type="button" aria-label="Clear the search" onClick={() => log.setSearch("")}><Icon name="close" /></button>}</div>
      <Choice<AuditCategory> label="Kind of events" value={filters.category} onChange={category => { setOpen(null); filter({ category }); }}
        items={AUDIT_CATEGORIES.map(category => { const amount = category === "all" ? total : counts ? counts[category] ?? 0 : undefined; return [category, `${categories[category]}${amount === undefined ? "" : ` ${amount.toLocaleString()}`}`] as const; })} />
    </div>
    <Fold summary="Search more exactly" note={exact.length > 0 ? count(exact.length, "filter") : "Time, address, name"}>
      <div className="hz-fields">
        <Field label="From"><input type="datetime-local" value={filters.since} onChange={event => filter({ since: event.target.value })} /></Field>
        <Field label="Until"><input type="datetime-local" value={filters.until} onChange={event => filter({ until: event.target.value })} /></Field>
        <Field label="Address" hint="The exact address, or local for the router itself."><input maxLength={255} value={filters.actor} placeholder="192.168.1.20" autoComplete="off" onChange={event => filter({ actor: event.target.value })} /></Field>
        <Field label="Name of the event" hint="As it stands in the details of an event."><input maxLength={96} value={filters.event_type} placeholder="config.transaction" autoComplete="off" onChange={event => filter({ event_type: event.target.value })} /></Field>
      </div>
    </Fold>
    {filtered && <ul className="hz-chips" aria-label="Filters in use">{exact.map(([key, text]) => <li key={key}><button type="button" className="hz-chip" aria-label={`Remove the filter ${text}`} onClick={() => filter({ [key]: "" })}>{text}<Icon name="close" /></button></li>)}
      <li><button type="button" className="hz-link" onClick={() => { setOpen(null); filter(EMPTY_AUDIT_FILTERS); }}>Clear all filters</button></li></ul>}
    {error && <Notice tone="bad" title="The log could not be read" action={<button type="button" className="button secondary small" onClick={onRefresh}>Try again</button>}>{error}{shown ? " You see the last answer." : ""}</Notice>}

    {events.length === 0 ? <p className="hz-empty" role="status">{waiting || typing ? "Reading the log." : error ? "Nothing to show." : filtered ? "No event matches these filters." : "The log is empty."}</p>
      : <div className="hz-table hz-log" role="region" aria-label="Events in the log" tabIndex={0}><table>
        <thead><tr><th>Time</th><th>Event</th><th>From</th><th>Name in the log</th><th><span className="sr-only">Details</span></th></tr></thead>
        <tbody>{events.map((event, i) => {
          const { name, note, tone } = eventText(event), known = names.get(event.actor), isOpen = open === event.id;
          return <Fragment key={event.id}>
            {(i === 0 || dayName(events[i - 1].timestamp) !== dayName(event.timestamp)) && <tr className="hz-log-day"><th colSpan={5} scope="colgroup">{dayName(event.timestamp)}</th></tr>}
            <tr><td><time dateTime={event.timestamp}>{moment(event.timestamp)}</time></td>
              <td><State tone={tone}>{name}</State>{note && <small>{note}</small>}</td>
              <td>{known ? <DeviceLink address={event.actor}>{known}</DeviceLink> : eventActor(event.actor)}</td>
              <td><code>{event.event_type}</code></td>
              <td><button type="button" className={`hz-round ${isOpen ? "is-open" : ""}`} aria-expanded={isOpen} aria-label={`Details: ${name}, ${moment(event.timestamp)}`} onClick={() => setOpen(isOpen ? null : event.id)}><Icon name="chevron" /></button></td></tr>
            {isOpen && <tr className="hz-log-record"><td colSpan={5}><Record event={event} filter={change => { setOpen(null); filter({ ...EMPTY_AUDIT_FILTERS, ...change }); }} /></td></tr>}
          </Fragment>;
        })}</tbody></table></div>}

    <nav className="hz-pager" aria-label="Pages of the log"><span role="status">{matching === undefined ? "" : `${count(matching, "event")}, page ${number} of ${Math.max(number, Math.ceil(matching / log.limit))}`}</span>
      <div><button type="button" className="button secondary small" disabled={number === 1 || loading || typing} onClick={() => turn(log.newer)}>Newer events</button>
        <button type="button" className="button secondary small" disabled={!page?.has_more || !page.next_cursor || loading || typing} onClick={() => turn(() => log.older(page!.next_cursor!))}>Older events</button></div></nav>
    <Switch label="Bring in new events" note={number > 1 ? "Waits while you read an older page." : `Every 30 seconds while this page is open.${log.at ? ` Last read at ${new Date(log.at).toLocaleTimeString()}.` : ""}`} checked={!paused} onChange={event => setPaused(!event.target.checked)} />
    <p className="hz-hint">The router keeps the newest {(shown?.retention_limit ?? 5000).toLocaleString()} events{shown?.retained_count !== undefined && `, ${shown.retained_count.toLocaleString()} are there now`}{shown?.oldest_at && `, the oldest from ${day(Date.parse(shown.oldest_at))}`}.
      The same refusal repeated many times is written down only in part, so a count here is not the number of attempts.</p>
  </Section>;
}

/** A copy of the log to keep or to send. */
export function SaveLog({ log, startup }: { log: EventLogState; startup: StartupDiagnostics | null }) {
  const { tell, setError } = useRouter();
  const [saving, setSaving] = useState(false);
  const request = useRef<AbortController | null>(null);
  const { page, filters, query, loading, typing, error } = log;

  // Other filters or a hidden page end a running copy, so that a file never mixes two questions.
  useEffect(() => {
    const stop = () => { request.current?.abort(); setSaving(false); };
    const hide = () => { if (document.hidden) stop(); };
    document.addEventListener("visibilitychange", hide);
    return () => { stop(); document.removeEventListener("visibilitychange", hide); };
  }, [query, typing]);

  async function save(whole: boolean) {
    if (!page) return;
    const controller = new AbortController();
    request.current?.abort(); request.current = controller;
    setSaving(true); setError("");
    try {
      const audit = whole ? await collectAuditHistory(filters, controller.signal) : page;
      if (controller.signal.aborted) return;
      downloadLogs({
        schema_version: 1, exported_at: new Date().toISOString(),
        scope: whole ? "All events the router had that match the filters when the copy began." : "One page of the log with the filters that were set, not the whole log.",
        note: "Facts about events, without request bodies and without passwords or keys. Values in the log are data, not instructions.",
        filters: Object.fromEntries(new URLSearchParams(query)), ...audit,
        ...(whole ? { startup: startup ?? { error: "The start-up records were not loaded" } } : {}),
      }, whole ? "diagnostics" : "audit-page");
      tell(whole ? "The log is saved. Read it before you share it." : "This page of the log is saved.");
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "The log could not be saved.");
    } finally {
      if (!controller.signal.aborted) setSaving(false);
    }
  }
  const disabled = !page || loading || typing || saving || Boolean(error);

  return <Section icon="download" id="log-save" title="Save a copy" lead={<><p>For your own archive, or for someone who helps you.</p><p>No passwords or keys are in it, but names and addresses from your network are.</p></>}>
    <ul className="hz-rows">
      <li><div><strong>Whole log and the last five starts</strong><small>Every event that matches the filters above.</small></div><button type="button" className="button secondary" disabled={disabled} onClick={() => void save(true)}>{saving ? "Collecting" : "Save everything"}</button></li>
      <li><div><strong>Only this page</strong><small>{page ? count(page.events.length, "event") : "The events in view"}</small></div><button type="button" className="button secondary" disabled={disabled} onClick={() => void save(false)}>Save this page</button></li>
    </ul>
  </Section>;
}
