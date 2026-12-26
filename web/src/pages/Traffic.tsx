import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { AccountingSnapshot, DeviceUsage, MonthUsage, RouterConfig, TrafficInsights } from "../api-types";
import DeviceLink, { useDevice } from "../components/DeviceLink";
import { isValidIPv4 } from "../components/deviceReservation";
import DraftSetting from "../components/DraftSetting";
import TablePager, { useTablePage } from "../components/TablePager";
import { Columns } from "../horizon/Columns";
import { bytes, byteUnit, count, mbps, moment } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { Choice, deviceIcon, Field, Icon, Notice, Reading, Section, Sign, State, type Tone } from "../horizon/ui";
import { confirmAction } from "../lib/confirmAction";
import { downloadUsage, sortUsage } from "../lib/monthlyTraffic";
import { byHour, columnNames, periodName, periods, utcDate, utcNote, type Period } from "../lib/periods";
import { useResource } from "../lib/useResource";

const LATEST = 6, KEEP = [3, 6, 13, 24], LATE = 15 * 60_000;
/** The router reads zero, a negative number and a missing value as 13 months. */
const keptMonths = (config: RouterConfig) => (config.accounting?.retention_months ?? 0) > 0 ? config.accounting!.retention_months : 13;

const monthDate = (month: string) => new Date(`${month}-01T00:00:00Z`);
const monthName = (month: string) => utcDate(monthDate(month), { month: "long", year: "numeric" });
const nameOf = (device: DeviceUsage) => device.hostname || device.address;

const amount = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const isUsage = (device: DeviceUsage) => typeof device?.address === "string" && (device.hostname == null || typeof device.hostname === "string") && [device.rx_bytes, device.tx_bytes, device.total_bytes].every(amount);
const isInsights = (value: unknown): value is TrafficInsights => {
  const body = value as TrafficInsights | null;
  return Array.isArray(body?.points) && Array.isArray(body.devices) && body.points.every(point => amount(point?.samples) && amount(point.rx_bytes) && amount(point.tx_bytes)) && body.devices.every(isUsage);
};
const isMonths = (value: unknown): value is AccountingSnapshot => {
  const body = value as AccountingSnapshot | null;
  return body?.available === true && body.enabled === true && Array.isArray(body.months) && body.months.every(month => /^\d{4}-(0[1-9]|1[0-2])$/.test(month?.month) && Array.isArray(month.devices) && amount(month.total_bytes) && month.devices.every(isUsage));
};

/** How much went in and out during one period, and which devices moved it. */
function Usage() {
  const [period, setPeriod] = useState<Period>("today");
  const { data, error, loading } = useResource(`/api/v1/accounting/insights?period=${period}`, isInsights, { keep: true });
  // While another period is on its way, everything below still describes the last one.
  const usage = data?.enabled ? data : null, shown = usage?.period ?? period, observed = usage?.points.some(point => point.samples > 0) ?? false, total = usage?.total_bytes ?? 0;
  const days = usage ? Math.max(1, Math.ceil((Date.parse(usage.until) - Date.parse(usage.from)) / 86_400_000)) : 1;
  const late = usage?.collected_at && shown !== "yesterday" && Date.now() - Date.parse(usage.collected_at) > LATE;
  const began = usage?.history_started_at && Date.parse(usage.history_started_at) > Date.parse(usage.from) ? usage.history_started_at : null;
  const columns = usage?.points.map((point, i) => {
    const seen = point.samples > 0;
    return { ...columnNames(point.start, shown, i === usage.points.length - 1), above: seen ? point.rx_bytes : null, below: seen ? point.tx_bytes : null };
  }) ?? [];
  const top = usage?.devices.slice(0, 6) ?? [], rest = Math.max(0, total - top.reduce((sum, device) => sum + device.total_bytes, 0));
  const share = (part: number) => total > 0 ? part / total * 100 : 0;

  return <>
    <Section id="traffic-usage" span={8} busy={loading && Boolean(usage)} title={observed ? bytes(total) : "In and out"}
      lead={usage && observed && <>{bytes(usage.rx_bytes)} down, {bytes(usage.tx_bytes)} up{usage.peak_sample_mbps != null && `, at most ${mbps(usage.peak_sample_mbps)} Mbps`}{!byHour(shown) && `, ${bytes(total / days)} a day`}.</>}
      action={<Choice label="Traffic period" items={periods} value={period} onChange={setPeriod} />}>
      {error ? <Notice tone="bad">{error.startsWith("Invalid") ? "Traffic history is not available on this firmware." : "Traffic history is unavailable."} Usage is unknown.</Notice>
        : !usage ? <p className="hz-empty" role="status">Loading measured traffic.</p>
          : usage.available === false ? <Notice tone="bad">The store for traffic history is unavailable.</Notice>
            : <Columns columns={columns} names={["Download", "Upload"]} format={bytes} unit={byteUnit} label={`Traffic, ${periodName(shown)}`}
              empty="No samples for this period yet. The history begins after two rounds of counting, five minutes apart." />}
      {late && <Notice tone="warning">Counting is delayed. The last sample was taken {moment(new Date(usage.collected_at!))}.</Notice>}
      {usage && <p className="hz-hint">{utcNote(shown, usage.from)} An empty place means that nobody was counting.{began && ` The history begins on ${moment(new Date(began))}.`}</p>}
    </Section>

    <Section id="traffic-devices" span={4} busy={loading && Boolean(usage)} title="Most active" lead={periods.find(([id]) => id === shown)?.[1]}>
      {top.length === 0 ? <p className="hz-empty">{error ? "The usage by device is unavailable." : "No device was measured in this period."}</p> : <ol className="hz-ranking">
        {top.map(device => <li key={device.address}><DeviceLink address={device.address}>{nameOf(device)}</DeviceLink><strong>{bytes(device.total_bytes)}</strong>
          <progress max={Math.max(1, total)} value={device.total_bytes} aria-label={`${nameOf(device)}, share of the traffic`} /><span>{share(device.total_bytes).toFixed(1)}%</span></li>)}
        {rest > 0 && <li><span>Other devices</span><strong>{bytes(rest)}</strong><progress max={Math.max(1, total)} value={rest} aria-label="Other devices, share of the traffic" /><span>{share(rest).toFixed(1)}%</span></li>}</ol>}
    </Section>
  </>;
}

/** Every month that is kept, as a column that opens its list of devices. */
function Months({ months, selected, onSelect }: { months: MonthUsage[]; selected: MonthUsage; onSelect: (month: string) => void }) {
  // Time runs from left to right, although the router sends the newest month first.
  const shown = [...months].reverse(), peak = Math.max(1, ...months.map(month => month.total_bytes));
  function move(event: KeyboardEvent, index: number) {
    const next = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: shown.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const month = shown[(next + shown.length) % shown.length].month;
    onSelect(month);
    document.getElementById(`month-${month}`)?.focus();
  }
  // On a narrow screen the newest months stand at the far end.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => { strip.current?.scrollTo({ left: strip.current.scrollWidth }); }, [months.length]);
  return <div ref={strip} className="hz-months" role="tablist" aria-label="Month">{shown.map((month, i) => {
    const height = Math.max(2, month.total_bytes / peak * 74), active = month === selected;
    return <button key={month.month} id={`month-${month.month}`} type="button" role="tab" aria-selected={active} aria-controls="month-devices" tabIndex={active ? 0 : -1} aria-label={`${monthName(month.month)}, ${bytes(month.total_bytes)}`}
      onClick={() => onSelect(month.month)} onKeyDown={event => move(event, i)}>
      <svg viewBox="0 0 26 74" aria-hidden="true"><rect y={74 - height} width="26" height={height} rx="4" /></svg>
      <b>{utcDate(monthDate(month.month), { month: "short" })}</b><small>{bytes(month.total_bytes)}</small></button>;
  })}</div>;
}

function Monthly({ kept }: { kept: number }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [older, setOlder] = useState(false);
  const [chosen, setChosen] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("total");
  const [again, setAgain] = useState(0);
  const { data, error, loading } = useResource(`/api/v1/accounting?months=${older ? kept : Math.min(kept, LATEST)}`, isMonths, { refresh: String(again), keep: true });
  const months = data?.months ?? [], month = months.find(item => item.month === chosen) ?? months[0];
  const sorted = useMemo(() => month ? sortUsage(month.devices, sort) : [], [month, sort]);
  const devices = useMemo(() => { const term = query.trim().toLowerCase(); return term ? sorted.filter(device => `${nameOf(device)} ${device.address}`.toLowerCase().includes(term)) : sorted; }, [sorted, query]);
  const { visible, pager } = useTablePage(devices, 10);
  const open = useDevice();
  const before = month && months[months.indexOf(month) + 1], change = month && before && before.total_bytes > 0 ? (month.total_bytes - before.total_bytes) / before.total_bytes * 100 : null;
  const select = (next: string) => { setChosen(next); pager.setPage(0); };

  return <Section id="traffic-months" title={month ? monthName(month.month) : "By month"} headingRef={heading} busy={loading && Boolean(data)}
    lead={month && <>{bytes(month.total_bytes)} by {count(month.devices.length, "device")}{change !== null && <span title={`${monthName(before!.month)}: ${bytes(before!.total_bytes)}`}>, {change >= 0 ? "+" : ""}{change.toFixed(0)}% against {utcDate(monthDate(before!.month), { month: "long" })}</span>}.</>}
    action={<>{month && kept > LATEST && (older || months.length === LATEST) && <button type="button" className="button secondary small" aria-expanded={older} onClick={() => { setOlder(!older); if (older && months.indexOf(month) >= LATEST) select(""); }}>{older ? `Latest ${LATEST} months` : "Show older months"}</button>}
      <button type="button" className="button quiet small" disabled={loading} onClick={() => setAgain(value => value + 1)}>Refresh</button></>}>
    {error && <Notice tone="bad" action={<button type="button" className="button secondary small" onClick={() => setAgain(again + 1)}>Retry</button>}>The monthly totals could not be read.</Notice>}
    {!error && !data && <p className="hz-empty" role="status">Loading monthly traffic.</p>}
    {data && !month && <Notice title="Counting has just begun">The router reads the counters every five minutes. The first totals appear after that.</Notice>}
    {months.length > 1 && <Months months={months} selected={month} onSelect={select} />}
    {month && <div id="month-devices" role={months.length > 1 ? "tabpanel" : undefined} aria-labelledby={months.length > 1 ? `month-${month.month}` : undefined}>
      <div className="hz-toolbar">
        <label className="hz-search"><Icon name="search" /><input type="search" aria-label="Search monthly traffic" placeholder="Name or address" value={query} onChange={event => { setQuery(event.target.value); pager.setPage(0); }} /></label>
        <select aria-label="Sort monthly traffic" value={sort} onChange={event => { setSort(event.target.value); pager.setPage(0); }}><option value="total">Most traffic first</option><option value="download">Most download first</option><option value="upload">Most upload first</option><option value="name">By name</option></select>
        <button type="button" className="button quiet small" disabled={devices.length === 0} title="All devices of this month that match the search" onClick={() => downloadUsage(month.month, devices)}>Export CSV</button>
        {query.trim() && <span role="status">{devices.length} of {month.devices.length} devices. Shares are of the full month.</span>}
      </div>
      {devices.length === 0 ? <p className="hz-empty">{query ? "No device matches this search." : "No device was counted in this month."}</p>
        : <div className="hz-table is-open is-amounts"><table aria-label="Traffic of this month by device"><thead><tr><th>Device</th><th className="is-number">Download</th><th className="is-number">Upload</th><th className="is-number">Total</th><th>Share</th><th><span className="sr-only">Open</span></th></tr></thead>
          <tbody>{visible.map(device => { const share = month.total_bytes > 0 ? device.total_bytes / month.total_bytes * 100 : 0, name = nameOf(device); return <tr key={device.address}>
            <td><div className="hz-who"><Sign icon={deviceIcon(name)} /><div>{isValidIPv4(device.address) ? <button type="button" className="hz-row-open" onClick={event => { event.currentTarget.focus({ preventScroll: true }); open(device.address); }}>{name}</button> : <strong>{name}</strong>}
              {device.hostname && <small className="is-detail">{device.address}</small>}</div></div></td>
            <td data-label="Down" className="is-number">{bytes(device.rx_bytes)}</td><td data-label="Up" className="is-number">{bytes(device.tx_bytes)}</td><td className="is-number is-main"><strong>{bytes(device.total_bytes)}</strong></td>
            <td className="is-detail"><span className="hz-share"><progress max="100" value={share} aria-label={`Share of this month for ${device.address}`} />{share.toFixed(1)}%</span></td>
            <td className="hz-row-go">{isValidIPv4(device.address) && <Icon name="arrow" />}</td></tr>; })}</tbody></table></div>}
      <TablePager label="Monthly traffic pages" heading={heading} pager={pager} />
    </div>}
  </Section>;
}

const lengthOf = (months: number) => months % 12 === 0 ? count(months / 12, "year") : count(months, "month");

export default function Traffic() {
  const { config, day, dayFailed, locked, changePending, applyConfig } = useRouter();
  const enabled = Boolean(config.accounting?.enabled), kept = Math.min(keptMonths(config), 24);
  const busiest = day?.usage.devices.reduce<DeviceUsage | null>((best, device) => device.total_bytes > (best?.total_bytes ?? 0) ? device : best, null);
  const [tone, state]: [Tone, string] = !enabled ? ["off", "Counting is off"] : dayFailed ? ["warning", "Counters unavailable"] : day ? ["good", "Counting"] : ["neutral", "Loading"];

  /** Turning the counting off deletes what was counted, so it asks first. */
  async function toggle() {
    if (enabled && !await confirmAction("The traffic history of every device is deleted. This cannot be undone.", { title: "Stop counting traffic?", confirmLabel: "Stop and delete history", danger: true })) return;
    void applyConfig(next => { next.accounting = { ...next.accounting, enabled: !enabled, retention_months: keptMonths(next) }; }, enabled ? "Traffic is no longer counted." : "Traffic is counted from now on.");
  }

  return <div id="traffic">
    <PageScene tone={tone} lead={<p>How much went through the line, when, and by which device.</p>}
      power={{ label: "Count traffic per device", checked: enabled, disabled: locked || changePending, onChange: () => void toggle() }}
      facts={enabled && day && <>
        <Reading label="Downloaded" note="Since midnight UTC">{bytes(day.usage.rx_bytes)}</Reading>
        <Reading label="Uploaded" note="Since midnight UTC">{bytes(day.usage.tx_bytes)}</Reading>
        <Reading label="Highest rate" note="Average over five minutes">{day.usage.peak_sample_mbps == null ? "No reading" : `${mbps(day.usage.peak_sample_mbps)} Mbps`}</Reading>
        <Reading label="Most active" note={busiest && bytes(busiest.total_bytes)}>{busiest ? <DeviceLink address={busiest.address}>{nameOf(busiest)}</DeviceLink> : "Nobody yet"}</Reading>
      </>}>
      <State tone={tone}>{state}</State>
      {enabled && day ? <strong>{bytes(day.usage.total_bytes)} <small>today</small></strong> : <p className="hz-hostname">{enabled ? "No reading yet" : "Nothing is counted"}</p>}
    </PageScene>
    <div className="hz-page">
      {enabled ? <>
        <Usage />
        <Monthly kept={kept} />
        <DraftSetting id="traffic-settings" icon="calendar" span={12} title="Monthly totals are kept for" value={lengthOf(keptMonths(config))} note="Hours and days are kept for 32 days."
          lead="The current month counts as the first one." label="Save" success="Traffic history setting saved."
          read={current => ({ months: keptMonths(current) })} write={(next, draft) => { next.accounting = { ...next.accounting, enabled: Boolean(next.accounting?.enabled), retention_months: draft.months }; }}>
          {(draft, change) => <Field label="Keep monthly totals for" hint={draft.months < keptMonths(config) ? "Older months are deleted with the next round of counting. That cannot be undone." : undefined}>
            <select value={draft.months} onChange={event => change({ months: Number(event.target.value) })}>{[...new Set([...KEEP, draft.months])].sort((a, b) => a - b).map(months => <option key={months} value={months}>{lengthOf(months)}{months === 13 && ", a full year to compare"}</option>)}</select></Field>}
        </DraftSetting>
      </> : <Section icon="activity" title="See who uses the line" lead="The router adds up the bytes of each device every five minutes. Which sites it visits is not part of it, and nothing leaves the router."
        action={<button type="button" className="button primary" disabled={locked || changePending} onClick={() => void toggle()}>Start counting</button>} />}
    </div>
  </div>;
}
