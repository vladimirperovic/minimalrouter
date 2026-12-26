import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { DNSActivity as Activity, DNSRecentLookups } from "../api-types";
import DeviceLink from "../components/DeviceLink";
import { Alerts, CategoryLists, IgnoredNames } from "../components/DNSAlerts";
import TablePager, { useTablePage } from "../components/TablePager";
import { Columns } from "../horizon/Columns";
import { clock, count, moment, words } from "../horizon/format";
import { lastDay, type Outline } from "../horizon/landscape";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { Choice, Field, Fold, Icon, Notice, PageIndex, PageLink, Reading, Readings, Section, State, Switch, type Tone } from "../horizon/ui";
import { confirmAction } from "../lib/confirmAction";
import { riskCoverage, useDNSRisk } from "../lib/dnsRisk";
import { byHour, columnNames, periodName, periods, utcNote, type Period } from "../lib/periods";
import { useDNSRecording } from "../lib/useDNSRecording";
import { useResource } from "../lib/useResource";

const HOUR = 3_600_000, TOP = 6, KEEP = [7, 14, 30, 60, 90], LONGEST = 90;
const services: Record<string, string> = {
  adult: "Adult sites", youtube: "YouTube", tiktok: "TikTok", instagram: "Instagram", facebook: "Facebook", roblox: "Roblox", epic: "Epic Games", twitch: "Twitch", steam: "Steam", wiki: "Wikipedia",
};
const serviceName = (category: string | undefined) => category ? services[category] ?? category : "";
const seen = (epoch: number) => epoch > 0 ? moment(epoch * 1000) : "Unknown";
const number = (value: number) => value.toLocaleString();
const days = (amount: number) => count(amount, "day");

const isActivity = (value: unknown): value is Activity => {
  const body = value as Activity | null;
  return body?.available === true && body.enabled === true && Array.isArray(body.points) && Array.isArray(body.devices) && Array.isArray(body.sites) && Array.isArray(body.flagged)
    && Number.isFinite(body.total_lookups) && Number.isFinite(body.site_count);
};
const isRecent = (value: unknown): value is DNSRecentLookups => {
  const body = value as DNSRecentLookups | null;
  return body?.available === true && body.enabled === true && Array.isArray(body.entries);
};

/** Lookups per hour. The running hour is judged by the part that has passed. */
const lookupOutline = (points: Activity["points"], now: number): Outline => ({
  ...lastDay(points.map(point => {
    const start = Date.parse(point.start), passed = Math.min(HOUR, Math.max(HOUR / 6, now - start));
    return { start, end: start + HOUR, value: point.observed ? point.lookups / passed * HOUR : null };
  }), now),
  name: "Lookups", say: value => `${number(Math.round(value))} an hour`, peak: "Most", quiet: 1,
  caption: "The mountains show the DNS lookups of today, with yesterday behind them.",
});

/** What a device or the whole network looked up in one period. */
function History({ refresh }: { refresh: string }) {
  const [period, setPeriod] = useState<Period>("today");
  const [device, setDevice] = useState("");
  const [choices, setChoices] = useState<Activity["devices"]>([]);
  const query = new URLSearchParams({ period, ...(device && { device }) });
  const { data, error, loading } = useResource(`/api/v1/dns-activity?${query}`, isActivity, { refresh, interval: 60_000, keep: true });
  // The answer for one device names only that device, so the choice comes from the last answer for all of them.
  if (!device && data && !data.device && data.devices !== choices) setChoices(data.devices);

  const shown = data?.period ?? period, whose = data?.device ?? "", total = data?.total_lookups ?? 0, observed = data?.points.some(point => point.observed) ?? false;
  const label = (address: string) => choices.find(item => item.address === address)?.hostname || address;
  const columns = data?.points.map((point, i) => ({ ...columnNames(point.start, shown, i === data.points.length - 1), above: point.observed ? point.lookups : null })) ?? [];
  const busiest = data?.points.reduce((best, point, i) => point.lookups > (data.points[best]?.lookups ?? 0) ? i : best, 0) ?? 0;
  const busy = loading && Boolean(data), state = data?.collection?.state ?? "";

  return <>
    <Section icon="activity" id="dns-lookups" busy={busy} title={observed ? count(total, "lookup") : "Lookups"}
      lead={<>Every time a device asks for the address of a name{whose && <>, here by <strong>{label(whose)}</strong> alone</>}. One page can cause dozens of them.</>}
      action={<><div className="hz-toolbar"><select aria-label="Device" value={device} onChange={event => setDevice(event.target.value)}>
        <option value="">All devices</option>
        {device && !choices.some(item => item.address === device) && <option value={device}>{device}</option>}
        {choices.map(item => <option key={item.address} value={item.address}>{item.hostname ? `${item.hostname} (${item.address})` : item.address}</option>)}</select></div>
        <Choice label="Period" items={periods} value={period} onChange={setPeriod} /></>}>
      {error ? <Notice tone="bad">The DNS history is unavailable or incomplete, so nothing is shown.</Notice>
        : !data ? <p className="hz-empty" role="status">Loading lookups.</p>
          : <Columns columns={columns} names={["Lookups"]} format={number} label={`DNS lookups, ${periodName(shown)}`}
            empty="No lookups were recorded in this period. The first ones appear a few minutes after recording is turned on." />}
      {data && <Readings label="Lookups of this period">
        <Reading label="Sites" note="A name counts for the site it belongs to">{number(data.site_count)}</Reading>
        {!whose && <Reading label="Devices">{number(data.devices.length)}</Reading>}
        <Reading label={byHour(shown) ? "Busiest hour" : "Busiest day"} note={observed ? count(data.points[busiest].lookups, "lookup") : undefined}>{observed && columns[busiest] ? columns[busiest].label : "No reading"}</Reading>
        <Reading label="Collection" note="Read every minute" tone={state === "active" ? "good" : state === "starting" ? undefined : "warning"}>{state === "active" ? "Running" : state ? words(state) : "Unknown"}</Reading>
      </Readings>}
      {data && <p className="hz-hint">{utcNote(shown, data.from)} An empty place means that nothing was recorded.{data.history_started_at && ` The history begins on ${moment(new Date(data.history_started_at))}.`}
        {data.unitemized_lookups > 0 && ` ${count(data.unitemized_lookups, "lookup")} beyond the storage limit ${data.unitemized_lookups === 1 ? "is" : "are"} counted without a site.`}</p>}
    </Section>
    {data && !whose && <Devices devices={data.devices} total={total} busy={busy} />}
    {data && <Services alone={Boolean(whose)} flagged={data.flagged} busy={busy} />}
    {data && <Sites data={data} query={query.toString()} refresh={refresh} busy={busy} />}
    <Recent device={device} refresh={refresh} />
  </>;
}

function Devices({ devices, total, busy }: { devices: Activity["devices"]; total: number; busy: boolean }) {
  const [all, setAll] = useState(false);
  const share = (part: number) => total > 0 ? part / total * 100 : 0;
  return <Section icon="devices" span={6} id="dns-devices" busy={busy} title="Most active devices" lead="Share of lookups in this period. Addresses show their current device names.">
    {devices.length === 0 ? <p className="hz-empty">No device was recorded in this period.</p> : <ol className="hz-ranking">{devices.slice(0, all ? undefined : TOP).map(device => {
      const name = device.hostname || device.address;
      return <li key={device.address}><span><DeviceLink address={device.address}>{name}</DeviceLink><small className="hz-rank-detail">{device.hostname && `${device.address}, `}{count(device.sites, "site")}</small></span>
        <strong>{number(device.lookups)}</strong><progress max={Math.max(1, total)} value={device.lookups} aria-label={`${name}, share of the lookups`} /><span>{share(device.lookups).toFixed(1)}%</span></li>;
    })}</ol>}
    {devices.length > TOP && <button type="button" className="hz-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${devices.length}`}</button>}
  </Section>;
}

/** The services that a device schedule can limit, as far as they were used. */
function Services({ flagged, busy, alone }: { alone: boolean; flagged: Activity["flagged"]; busy: boolean }) {
  const groups = useMemo(() => {
    const found = new Map<string, Activity["flagged"]>();
    for (const item of flagged) found.set(item.category || "other", [...found.get(item.category || "other") ?? [], item]);
    const sum = (items: Activity["flagged"]) => items.reduce((amount, item) => amount + item.lookups, 0);
    return [...found].map(([category, items]) => ({ category, items: items.sort((a, b) => b.lookups - a.lookups), lookups: sum(items), devices: new Set(items.map(item => item.address)).size }))
      .sort((a, b) => Number(b.category === "adult") - Number(a.category === "adult") || b.lookups - a.lookups);
  }, [flagged]);

  return <Section icon="book" span={alone ? 12 : 6} id="dns-services" busy={busy} title="Known services" lead={<>Services the router knows by name, and who used them. Each can get its own hours for each device under <PageLink to="dns-filter">DNS Filter</PageLink>.</>}>
    {groups.length === 0 ? <p className="hz-empty">None of them was looked up in this period.</p> : <div>{groups.map(({ category, items, lookups, devices }) =>
      <Fold key={category} summary={category === "adult" ? <State tone="warning">{serviceName(category)}</State> : serviceName(category)} note={`${count(lookups, "lookup")} by ${count(devices, "device")}`}>
        <div className="hz-table is-brief"><table aria-label={`Lookups of ${serviceName(category)}`}><thead><tr><th>Device</th><th>Site</th><th className="is-number">Lookups</th><th className="is-number">Last</th></tr></thead>
          <tbody>{items.map(item => <tr key={`${item.address} ${item.site}`}><td data-label="Device"><DeviceLink address={item.address}>{item.hostname || item.address}</DeviceLink></td><td data-label="Site"><code>{item.site}</code></td>
            <td data-label="Lookups" className="is-number is-main">{number(item.lookups)}</td><td data-label="Last" className="is-number">{seen(item.last_seen)}</td></tr>)}</tbody></table></div>
      </Fold>)}</div>}
  </Section>;
}

/** The router answers with the 200 busiest sites. A search looks through all of them. */
function Sites({ data, query, refresh, busy }: { data: Activity; query: string; refresh: string; busy: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [text, setText] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(text), 250);
    return () => window.clearTimeout(timer);
  }, [text]);
  const found = useResource(`/api/v1/dns-activity?${query}&q=${encodeURIComponent(term)}`, isActivity, { enabled: Boolean(term), refresh, interval: 60_000, keep: true });
  const sites = term ? found.data?.sites ?? [] : data.sites, { visible, pager } = useTablePage(sites, 10);
  const searching = Boolean(term) && found.loading;

  return <Section icon="internet" id="dns-sites" headingRef={heading} title="Sites" busy={busy || (searching && Boolean(found.data))}
    lead={`${count(data.site_count, "site")}, busiest first.${data.site_count > data.sites.length && data.sites.length > 0 ? ` The first ${data.sites.length} are listed, and the search looks through all of them.` : ""}`}>
    <div className="hz-toolbar"><label className="hz-search"><Icon name="search" /><input type="search" aria-label="Search sites" placeholder="Part of a name" maxLength={64} autoCapitalize="none" autoComplete="off" spellCheck={false} value={text}
      onChange={event => { setText(event.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, "")); pager.setPage(0); }} /></label></div>
    {term && found.error ? <Notice tone="bad">The search did not get a complete answer.</Notice>
      : searching && !found.data ? <p className="hz-empty" role="status">Searching.</p>
        : sites.length === 0 ? <p className="hz-empty">{term ? "No site matches this search." : "No sites were recorded in this period."}</p>
          : <div className="hz-table is-brief"><table aria-label="Sites"><thead><tr><th>Site</th><th>Service</th><th className="is-number">Lookups</th><th className="is-number">Devices</th><th className="is-number">First</th><th className="is-number">Last</th></tr></thead>
            <tbody>{visible.map(site => <tr key={site.site}><td data-label="Site"><strong>{site.site}</strong></td><td data-label="Service">{site.category === "adult" ? <State tone="warning">{serviceName(site.category)}</State> : serviceName(site.category) || null}</td>
              <td data-label="Lookups" className="is-number is-main">{number(site.lookups)}</td><td data-label="Devices" className="is-number">{number(site.devices)}</td>
              <td data-label="First" className="is-number">{seen(site.first_seen)}</td><td data-label="Last" className="is-number">{seen(site.last_seen)}</td></tr>)}</tbody></table></div>}
    <TablePager label="Site pages" heading={heading} pager={pager} />
  </Section>;
}

function Recent({ device, refresh }: { device: string; refresh: string }) {
  const { data, error, loading } = useResource(`/api/v1/dns-activity/recent?${new URLSearchParams({ limit: "200", ...(device && { device }) })}`, isRecent, { refresh, interval: 60_000, keep: true });
  return <Section icon="clock" span={6} id="dns-recent" busy={loading && Boolean(data)} title="Latest lookups" lead="With the full name. These are kept in memory only, never on the disk, and are gone after a restart.">
    {error ? <Notice tone="bad">Recent lookups are unavailable.</Notice> : !data ? <p className="hz-empty" role="status">Loading.</p>
      : data.entries.length === 0 ? <p className="hz-empty">No lookups since the service started.</p>
        : <ol className="hz-rows is-tight is-scrolling" tabIndex={0} aria-label="Latest lookups">{data.entries.map((entry, i) => <li key={`${entry.at} ${entry.address} ${entry.name} ${i}`}>
          <div><code>{entry.name}</code><small>{entry.hostname || entry.address}{entry.category && `, ${serviceName(entry.category)}`}</small></div>
          <span className="hz-event"><time dateTime={entry.at}>{clock(new Date(entry.at))}</time>{entry.count > 1 && <small>{entry.count} times</small>}</span></li>)}</ol>}
  </Section>;
}

/** Turning the recording off, shortening it and deleting the history take something away, so each asks first. */
function Recording({ recording, done }: { recording: ReturnType<typeof useDNSRecording>; done: (text: string, erased: boolean) => void }) {
  const { setError, locked } = useRouter();
  const { settings, error, working, save, erase } = recording;
  const enabled = Boolean(settings?.available && settings.enabled), kept = settings?.retention_days ?? 30;
  const [draft, setDraft] = useState("");
  const wanted = Number(draft || kept), valid = Number.isInteger(wanted) && wanted >= 1 && wanted <= LONGEST, changed = valid && wanted !== kept;
  const disabled = working || locked || Boolean(error) || !settings?.available;

  async function run(task: () => Promise<void>, text: string, erased = false) {
    try { await task(); setDraft(""); done(text, erased); }
    catch (e) { setError(e instanceof Error ? e.message : "The change could not be saved."); }
  }
  async function toggle() {
    if (enabled && !await confirmAction("All recorded lookups and alerts are deleted. Ignored names stay. This cannot be undone.", { title: "Stop recording DNS activity?", confirmLabel: "Stop and delete history", danger: true })) return;
    void run(() => save(!enabled, kept), enabled ? "DNS activity is no longer recorded. The history is being deleted." : "DNS activity is recorded from now on. The first lookups appear within a minute.", true);
  }
  async function keep(event: FormEvent) {
    event.preventDefault();
    if (disabled || !changed) return;
    if (wanted < kept && !await confirmAction("Older lookups and alerts are deleted within the hour. This cannot be undone.", { title: `Keep only ${days(wanted)}?`, confirmLabel: `Keep ${days(wanted)}`, danger: true })) return;
    void run(() => save(enabled, wanted), `DNS activity is kept for ${days(wanted)}.`);
  }
  async function remove() {
    if (await confirmAction("All recorded lookups and alerts are deleted now. Recording goes on, and ignored names stay. This cannot be undone.", { title: "Delete the history?", confirmLabel: "Delete history", danger: true }))
      void run(erase, "The DNS history was deleted.", true);
  }

  return <Section icon="disk" span={enabled ? 6 : 12} id="dns-recording" title="Recording" lead={<><p>Lookup history stays on this router.</p>
    <p>A VPN, mobile data or encrypted DNS can bypass this resolver.</p></>}>
    {error && <Notice tone="bad">{error}</Notice>}
    {settings && !settings.available && <Notice tone="bad" title="DNS activity is unavailable.">The store for statistics could not be opened, so nothing is recorded.</Notice>}
    <Switch label="Record DNS activity" aria-label="Record DNS activity" note={enabled ? "Counts lookups for each device and site, and compares names with the lists behind the alerts. Turning it off deletes the history." : "Counts lookups for each device and site, and raises an alert when a name stands on a list of risky sites."}
      checked={enabled} disabled={disabled} onChange={() => void toggle()} />
    {enabled && <form className="hz-form" data-unsaved={changed} onSubmit={event => void keep(event)}>
      <Field label="Days to keep" hint={valid && wanted < kept ? "Everything older is deleted within the hour." : `Between 1 and ${LONGEST}. The day that is running counts as the first one.`}>
        <input type="number" inputMode="numeric" min="1" max={LONGEST} required disabled={disabled} value={draft || kept} onChange={event => setDraft(event.target.value)} /></Field>
      <div className="hz-actions"><Choice label="Usual lengths" items={KEEP.map(value => [String(value), days(value)] as const)} value={String(wanted)} onChange={setDraft} /></div>
      <div className="hz-actions"><button type="submit" className="button primary" disabled={disabled || !changed}>Save</button>{draft && changed && <button type="button" className="button quiet" onClick={() => setDraft("")}>Undo</button>}</div>
    </form>}
    {enabled && <div className="hz-row"><div><strong>Delete the history now</strong><small>Lookups and alerts of every device. Recording goes on.</small></div>
      <button type="button" className="button quiet is-bad" disabled={disabled} onClick={() => void remove()}>Delete history</button></div>}
  </Section>;
}

export default function DNSActivity() {
  const { tell } = useRouter();
  const { summary, error: riskError, refresh: refreshAlerts } = useDNSRisk();
  const recording = useDNSRecording();
  const { settings, error } = recording;
  const enabled = Boolean(settings?.available && settings.enabled);
  /** Counts how often everything was asked for again, and how often everything before was deleted. */
  const [round, setRound] = useState(0);
  const [erased, setErased] = useState(0);
  const refresh = `${round}:${erased}`;
  const today = useResource("/api/v1/dns-activity?period=today", isActivity, { enabled, generation: erased, interval: 60_000, refresh });
  const yesterday = useResource("/api/v1/dns-activity?period=yesterday", isActivity, { enabled, generation: erased, interval: HOUR, refresh });
  // Without recording there is nothing of its own to draw, and the page shows the traffic like the others.
  const outline = useMemo(() => enabled && today.data ? lookupOutline([...yesterday.data?.points ?? [], ...today.data.points], today.at) : null, [enabled, today.data, today.at, yesterday.data]);
  const alerts = summary?.new_count ?? 0, usage = enabled ? today.data : null;

  function reload() { setRound(round + 1); refreshAlerts(); }
  const [tone, state]: [Tone, string] = error && !settings ? ["neutral", "Status unavailable"] : !settings ? ["neutral", "Loading"] : !settings.available ? ["bad", "Unavailable"] : !enabled ? ["off", "Recording is off"]
    : riskError || !summary?.available ? ["neutral", "Alerts unavailable"] : alerts > 0 ? ["warning", count(alerts, "new alert")] : riskCoverage(summary) === "Monitoring" ? ["good", "Monitoring"] : ["warning", "Incomplete coverage"];

  return <div id="dns-activity">
    <PageScene tone={tone} outline={settings && (!enabled || today.error) ? undefined : outline} lead={<p>What was looked up, by which device, and what deserves a second look.</p>} facts={enabled && <>
      <Reading label="Sites" note="A name counts for the site it belongs to">{usage ? number(usage.site_count) : "Loading"}</Reading>
      <Reading label="Devices" note="Asked for something today">{usage ? number(usage.devices.length) : "Loading"}</Reading>
      <Reading label="New alerts" note={summary?.available ? riskCoverage(summary) === "Monitoring" ? "Watching all lists" : "Not every list is watched" : "The alerts could not be read"}>{summary?.available ? number(alerts) : "Unknown"}</Reading>
      <Reading label="Collection" note="Read every minute">{usage?.collection?.state === "active" ? "Running" : usage?.collection?.state ? words(usage.collection.state) : usage ? "Unknown" : "Loading"}</Reading>
      <Reading label="Kept for" note="Then it is deleted">{settings?.retention_days ? days(settings.retention_days) : "Unknown"}</Reading>
    </>}>
      <State tone={tone}>{state}</State>
      {usage ? <strong>{number(usage.total_lookups)} <small>lookups today</small></strong> : <p className="hz-hostname">{!settings ? "No reading yet" : enabled ? today.error ? "No reading" : "Loading" : "Nothing is recorded"}</p>}
      {!enabled && settings && <p>Turn recording on to see lookups and alerts</p>}
      {enabled && <button type="button" className="button secondary small" onClick={reload}>Refresh</button>}
    </PageScene>
    <div className="hz-page">
      <PageIndex items={[...(enabled ? [["dns-alerts", "Alerts"], ["dns-lookups", "Lookups"], ["dns-devices", "Most active devices"], ["dns-services", "Known services"], ["dns-sites", "Sites"], ["dns-recent", "Latest lookups"]] as Array<[string, string]> : []),
        ["dns-recording", "Recording"], ...(summary?.available ? [["dns-risk-lists", "Lists"], ["dns-ignored", "Ignored names"]] as Array<[string, string]> : [])]} />
      {enabled && <Alerts key={`alerts ${erased}`} />}
      {enabled && <History key={`history ${erased}`} refresh={refresh} />}
      <Recording recording={recording} done={(text, gone) => { tell(text); if (gone) setErased(erased + 1); reload(); }} />
      <CategoryLists />
      <IgnoredNames />
    </div>
  </div>;
}
