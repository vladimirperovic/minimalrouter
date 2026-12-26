import { useCallback, useEffect, useRef, useState } from "react";
import type { GatewaySummary } from "../api-types";
import { EditWindow } from "../components/DraftSetting";
import { Course, type Stop } from "../horizon/Course";
import { Dialog } from "../horizon/Dialog";
import { count, moment } from "../horizon/format";
import { Profile } from "../horizon/Profile";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { Choice, Field, Icon, Notice, PageLink, Reading, Readings, Section, Setting, State, type IconName, type Tone } from "../horizon/ui";
import { apiFetch, responseError } from "../lib/api";
import { confirmAction } from "../lib/confirmAction";
import { date, diagnosticAdvice, duration, finite, metric, record, summaryState, validDiagnostic, validEvents, validInsights, validPoints, validRecovery, validSummary, type Diagnostic, type Events, type Insights, type Recovery } from "../lib/gatewayQuality";
import { useResource } from "../lib/useResource";
import { useVisiblePolling } from "../lib/useVisiblePolling";

type WindowName = "1h" | "24h" | "7d" | "30d";
const hours = { "1h": 1, "24h": 24, "7d": 168, "30d": 720 };
const tones: Record<string, Tone> = { Healthy: "good", Degraded: "warning", Flapping: "warning", Offline: "bad", "Monitoring off": "off" };
const intervals = [15, 30, 60, 120, 300];
const recoveryStates: Record<string, [name: string, tone: Tone]> = { armed: ["Ready", "good"], paused: ["Off", "off"], waiting: ["Waiting", "neutral"], blocked: ["On hold", "warning"], verifying: ["Checking the line", "warning"], cooldown: ["Between attempts", "warning"], recovering: ["Reconnecting", "warning"] };
const services: Array<[id: string, label: string, note: string, verb: string]> = [
  ["wan-reconnect", "Reconnect WAN", "Renegotiate the PPPoE session", "Reconnect"],
  ["dns-dhcp-restart", "Restart DNS & DHCP", "Restart dnsmasq; leases are kept", "Restart"],
  ["wireguard-restart", "Restart WireGuard", "Restart the configured tunnel", "Restart"],
];
const time = (at?: string) => date(at) ? moment(new Date(at)) : "Unavailable";

function Outages({ outages }: { outages: Events["outages"] }) {
  if (outages.length === 0) return <p className="hz-empty">No outages in retained samples.</p>;
  return <ol className="hz-rows">{outages.map((outage, i) => {
    const internet = outage.cause === "internet";
    return <li key={`${outage.started_at}-${i}`}><div><strong>{internet ? "Internet unreachable" : "PPPoE link down"}</strong>
      <small>{time(outage.started_at)}{outage.partial ? ", start not observed" : ""}{internet ? ". PPPoE stayed connected" : ""}</small></div>
      <div className="hz-event"><State tone={outage.outcome === "recovered" ? "good" : outage.outcome === "ongoing" ? "bad" : "neutral"}>{outage.outcome === "recovered" ? internet ? "Internet restored" : "Link restored" : outage.outcome === "ongoing" ? "Still down at the last sample" : "Outcome unknown, measurement gap"}</State>
        <small>{duration(outage.duration_seconds)} observed, {outage.ended_at ? `restored ${time(outage.ended_at)}` : `last seen ${time(outage.last_observed_at)}`}</small></div></li>;
  })}</ol>;
}

function Targets({ onClose }: { onClose: () => void }) {
  const { gatewaySettings: settings, applyGatewayMonitoring } = useRouter();
  // A failed poll must not unmount an editor with unsaved addresses.
  const [last, setLast] = useState(settings);
  if (settings && settings !== last) setLast(settings);
  if (!last) return null;
  const { targets, interval_seconds: seconds } = last;
  const offered = intervals.includes(seconds) ? intervals : [...intervals, seconds].sort((a, b) => a - b);
  return <EditWindow title="Targets" lead="Two different public addresses that the router asks again and again. When they stop answering, the line is down." label="Save targets"
    blocked={settings ? undefined : "Monitoring settings unavailable. Your draft is kept until the router responds."}
    value={{ first: targets[0] ?? "", second: targets[1] ?? "", seconds }} onClose={onClose}
    validate={draft => draft.first.trim() === draft.second.trim() ? "Enter two different addresses." : ""}
    save={draft => applyGatewayMonitoring({ ...last, targets: [draft.first.trim(), draft.second.trim()], interval_seconds: draft.seconds })}>
    {(draft, change) => <div className="hz-fields">
      <Field label="Primary public IPv4"><input required inputMode="decimal" autoComplete="off" value={draft.first} onChange={event => change({ ...draft, first: event.target.value })} /></Field>
      <Field label="Secondary public IPv4"><input required inputMode="decimal" autoComplete="off" value={draft.second} onChange={event => change({ ...draft, second: event.target.value })} /></Field>
      <Field label="Sample interval" wide><select value={draft.seconds} onChange={event => change({ ...draft, seconds: Number(event.target.value) })}>
        {offered.map(n => <option key={n} value={n}>{n % 60 ? `${n} seconds` : count(n / 60, "minute")}</option>)}</select></Field>
    </div>}
  </EditWindow>;
}

function RecoveryDetails({ recovery, attempts, reconnects, onClose }: { recovery: Recovery | null; attempts: Events["recoveries"] | undefined; reconnects: string; onClose: () => void }) {
  return <Dialog title="Automatic recovery" lead={recovery?.reason ?? "The state could not be read."} onClose={onClose}><div className="hz-dialog-body">
    <Readings label="Automatic recovery" compact>
      <Reading label="Next attempt">{recovery?.next_attempt_at ? time(recovery.next_attempt_at) : "None planned"}</Reading>
      <Reading label="Last attempt" note={recovery?.last_attempt_at ? recovery.last_result || "In progress" : undefined}>{recovery?.last_attempt_at ? time(recovery.last_attempt_at) : "None"}</Reading>
      <Reading label="Reconnects" note="Last hour, last 24 hours">{reconnects}</Reading>
    </Readings>
    <p>After 3 minutes without a PPPoE link the router reconnects by itself, at most once every 10 minutes. Slow answers, lost packets and DNS failures never start a reconnect.</p>
    <h4>Attempts in the last 7 days</h4>
    {!attempts ? <p className="hz-empty">Recovery history unavailable.</p> : attempts.length === 0 ? <p className="hz-empty">No attempt was needed.</p>
      : <ol className="hz-rows is-tight">{attempts.map(event => <li key={event.id}>
        <div><strong>{event.event_type.includes("auto_recovery") ? "Automatic" : "Manual"}</strong><small>{time(event.timestamp)}</small></div>
        <div className="hz-event"><State tone={event.event_type.endsWith("failed") ? "bad" : "good"}>{event.event_type.endsWith("failed") ? "Failed" : "Completed"}</State>
          <small>{finite(Number(event.details.duration_seconds)) && event.details.duration_seconds !== undefined ? `Took ${duration(Number(event.details.duration_seconds))}` : "Duration not recorded"}</small></div></li>)}</ol>}
    <PageLink to="logs">Open the logs</PageLink>
  </div></Dialog>;
}

function Interruptions({ events, error, onClose }: { events: Events | null; error: boolean; onClose: () => void }) {
  return <Dialog title="Interruptions" lead="The last 7 days. Durations are approximate, and times without a measurement are not counted." onClose={onClose}><div className="hz-dialog-body">
    {error ? <p role="status">Event history unavailable.</p> : !events ? <p role="status">Loading events.</p> : <Outages outages={events.outages} />}
  </div></Dialog>;
}

function Addresses({ changes, onClose }: { changes: Insights["public_ip_changes"]; onClose: () => void }) {
  return <Dialog title="Public address" lead="Every change the router has seen in the last 30 days." onClose={onClose}><div className="hz-dialog-body">
    <ol className="hz-rows is-tight" aria-label="Public IP address changes">{changes.map(change => <li key={`${change.timestamp}-${change.new_ip}`}><code>{change.old_ip} → {change.new_ip}</code><time dateTime={change.timestamp}>{time(change.timestamp)}</time></li>)}</ol>
  </div></Dialog>;
}

export default function Gateway() {
  const { gatewaySummary: summary, gatewaySettings: settings, locked: busy, applyGatewayMonitoring } = useRouter();
  const [windowName, setWindowName] = useState<WindowName>("24h");
  const [refresh, setRefresh] = useState(0);
  const [measured, setMeasured] = useState<GatewaySummary | null>(null);
  const [now, setNow] = useState(Date.now());
  const [action, setAction] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [diagnostics, setDiagnostics] = useState<{ result: Diagnostic; at: string } | null>(null);
  const request = useRef<AbortController | null>(null);
  const [open, setOpen] = useState<"targets" | "recovery" | "outages" | "addresses" | null>(null);
  const close = () => setOpen(null);
  const again = String(refresh);
  const history = useResource(`/api/v1/gateway/history?window=${windowName}`, validPoints, { refresh: again });
  const insights = useResource("/api/v1/gateway/insights", validInsights, { refresh: again });
  const events = useResource("/api/v1/gateway/events", validEvents, { refresh: again, enabled: open === "recovery" || open === "outages" });
  const recovery = useResource("/api/v1/gateway/recovery", validRecovery, { refresh: again });
  useEffect(() => () => request.current?.abort(), []);

  const latest = measured && Date.parse(measured.timestamp || "") > Date.parse(summary?.timestamp || "1970-01-01") ? measured : summary;
  const interval = settings?.interval_seconds ?? 30;
  const updateClock = useCallback(async () => {
    const current = Date.now();
    setNow(current);
    const at = Date.parse(latest?.timestamp ?? "");
    if (!Number.isFinite(at)) return 0;
    if (at > current + 5000) return Math.min(30_000, at - current - 4999);
    // Re-render when the measurement becomes stale, not once a second.
    return Math.max(0, at + Math.max(120, interval + 30) * 1000 + 1 - current);
  }, [latest?.timestamp, interval]);
  useVisiblePolling(updateClock, 0);

  const status = summaryState(latest, interval, now);
  const tone = tones[status] ?? "neutral";
  const live = !["Unavailable", "Stale", "Monitoring off", "Unknown"].includes(status);
  const locked = busy || !!action;
  const coverage = insights.data;
  const targets = Array.isArray(latest?.targets) ? latest.targets.filter(target => record(target) && typeof target.target === "string" && typeof target.reachable === "boolean") : [];
  const answering = targets.filter(target => target.reachable).length;
  const [recoveryName, recoveryTone] = recovery.data ? recoveryStates[recovery.data.state] ?? [recovery.data.state, "neutral"] : ["Unknown", "neutral" as Tone];
  const advice = diagnostics ? diagnosticAdvice[diagnostics.result.cause] : undefined;

  const run = async (kind: string, path: string) => {
    if (request.current || busy) return;
    const controller = new AbortController();
    request.current = controller;
    setAction(kind); setError(""); setNotice("");
    if (kind === "diagnose") setDiagnostics(null);
    try {
      const response = await apiFetch(path, { method: "POST", signal: controller.signal });
      if (!response.ok) throw new Error(await responseError(response, "Check failed. Try again."));
      const body: unknown = await response.json();
      if (controller.signal.aborted) return;
      if (kind === "probe") {
        if (!validSummary(body) || !date(body.timestamp) || !body.available) throw new Error("No valid measurement returned.");
        setMeasured(body); setNotice("Fresh gateway measurement received.");
      } else if (kind === "diagnose") {
        if (!validDiagnostic(body)) throw new Error("Diagnostics returned an invalid response. Please try again.");
        setDiagnostics({ result: body, at: new Date().toISOString() });
      } else {
        if (!record(body) || body.success !== true) throw new Error("Service completion could not be verified. Check Logs before retrying.");
        setNotice("Service recovery completed. Check now to verify current connectivity.");
      }
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Request failed."); }
    finally { if (!controller.signal.aborted) { request.current = null; setAction(""); setRefresh(value => value + 1); } }
  };
  const restart = async ([id, label, note]: (typeof services)[number]) => {
    const warning = id === "wireguard-restart" ? "If you are connected through this tunnel, your session will disconnect." : "Active sessions may be disconnected briefly.";
    if (await confirmAction(`${note}. ${warning}`, { title: `${label}?`, confirmLabel: label, danger: true })) void run(id, `/api/v1/system/actions/${id}`);
  };

  // What the last check found, and until there is one what the monitoring already knows.
  const stop = (id: string, icon: IconName, title: string, known: Tone, text: string): Stop => {
    const check = diagnostics?.result.checks[id];
    if (check) return { icon, title, tone: check.ok ? "good" : "bad", children: check.detail };
    return action === "diagnose" ? { icon, title, tone: "neutral", children: "Checking" } : { icon, title, tone: known, children: text };
  };

  return <div id="gateway">
    <PageScene tone={tone} lead={<p>How well the line answers, what interrupted it and what the router did about it.</p>}
      power={settings ? { label: "Watch the line", checked: settings.enabled, disabled: locked, note: settings.enabled ? undefined : "Nothing is measured, and a lost line is not reconnected.",
        onChange: enabled => void applyGatewayMonitoring({ ...settings, enabled }) } : undefined}
      facts={<>
        <Reading label="Jitter" note="How much the answers vary">{live ? metric(latest?.jitter_ms, " ms") : "Unavailable"}</Reading>
        <Reading label="Packet loss" note="Latest sample">{live ? metric(latest?.packet_loss_percent, "%") : "Unavailable"}</Reading>
        <Reading label="Connected for" note={live && latest?.link.peer_ip ? `Peer ${latest.link.peer_ip}` : "Peer unavailable"}>{live && finite(latest?.pppoe_uptime_seconds) ? duration(latest.pppoe_uptime_seconds) : "Unavailable"}</Reading>
        <Reading label="Availability, 30 days" note={coverage?.available ? `${duration(coverage.sampled_hours * 3600)} sampled` : "From observed link samples"}>{coverage?.available && coverage.samples > 0 ? `${coverage.uptime_percent.toFixed(2)}%` : insights.error ? "Unavailable" : coverage ? "Collecting" : "Loading"}</Reading>
      </>}>
      <State tone={tone}>{status}</State>
      {live ? <strong>{metric(latest?.latency_ms, " ms")} <small>latency</small></strong> : <p className="hz-hostname">No reading</p>}
      <p>Measured {time(latest?.timestamp)} <button type="button" className="hz-link" disabled={locked || !settings?.enabled} onClick={() => void run("probe", "/api/v1/gateway/probe")}>{action === "probe" ? "Checking" : "Check now"}</button></p>
    </PageScene>

    <div className="hz-page">
      {error && <Notice tone="bad" dismiss="Dismiss error" onDismiss={() => setError("")}>{error}</Notice>}
      {notice && <Notice tone="good" dismiss="Dismiss notice" onDismiss={() => setNotice("")}>{notice}</Notice>}

      <Section title="The way to the Internet"
        action={<button type="button" className="button primary" disabled={locked || !settings?.enabled} onClick={() => void run("diagnose", "/api/v1/gateway/diagnose")}><Icon name="pulse" />{action === "diagnose" ? "Diagnosing" : "Diagnose connection"}</button>}>
        <Course label="The way to the Internet" beat={live && tone !== "bad" ? Date.parse(latest?.timestamp ?? "") || undefined : undefined} stops={[
          stop("pppoe", "plug", "Provider", !live ? "neutral" : latest?.link.connected ? "good" : "bad", !live ? "Unknown" : latest?.link.connected ? latest.link.local_ip ? `Connected as ${latest.link.local_ip}` : "Connected" : "No PPPoE session"),
          stop("internet", "internet", "Internet", !live || targets.length === 0 ? "neutral" : answering === targets.length ? "good" : answering > 0 ? "warning" : "bad", !live || targets.length === 0 ? "Unknown" : `${answering} of ${targets.length} targets answer`),
          stop("dns", "book", "Names", "neutral", "Press Diagnose to check"),
          stop("https", "lock", "Web pages", "neutral", "Press Diagnose to check"),
        ]} />
        {diagnostics && <Notice tone={diagnostics.result.overall === "healthy" ? "good" : "warning"} title={diagnostics.result.overall === "healthy" ? "Internet path is healthy" : `Likely problem: ${diagnostics.result.cause.replaceAll("_", " ")}`}>
          {advice ? <>{advice.text} {diagnostics.result.cause === "internet_reachability" ? <button type="button" className="hz-link" onClick={() => setOpen("targets")}>{advice.label}</button> : <a href={advice.href}>{advice.label}</a>}</> : `Checked ${time(diagnostics.at)}`}</Notice>}
      </Section>

      <Section title="History" action={<Choice label="History period" items={(Object.keys(hours) as WindowName[]).map(name => [name, name] as const)} value={windowName} onChange={setWindowName} />}>
        {history.error ? <p className="hz-empty" role="status">History unavailable. Previous samples cleared.</p> : !history.data ? <p className="hz-empty" role="status">Loading history.</p>
          : <Profile key={windowName} label="Latency and packet loss history" name="Latency" secondName="Jitter" belowName="Packet loss" height={300} span={hours[windowName] * 3_600_000}
            samples={history.data.points.map(point => ({ time: Date.parse(point.timestamp), value: point.latency_ms ?? null, second: point.jitter_ms ?? null, below: point.packet_loss_percent, alert: point.state === "offline" ? "Offline" : point.state === "flapping" ? "Unstable link" : undefined }))}
            format={value => `${Number(value.toFixed(1))} ms`} empty={history.data.points.length ? "No probe was answered in this period." : "No measured samples in this period."} />}
      </Section>

      <Section title="Targets" span={7} id="gateway-targets" lead={!settings ? "Monitoring settings unavailable." : settings.enabled ? `Asked every ${duration(settings.interval_seconds)}` : "Monitoring is off."}
        action={<button type="button" className="button secondary small" disabled={!settings} onClick={event => { event.currentTarget.focus(); setOpen("targets"); }}>Edit targets</button>}>
        {!live ? <p className="hz-empty">Current target measurements unavailable.</p> : targets.length === 0 ? <p className="hz-empty">No target results returned.</p>
          : <ul className="hz-rows is-tight">
            {targets.map(target => <li key={target.target}><div><strong>{target.target}</strong><State tone={target.reachable ? "good" : "bad"}>{target.reachable ? "Reachable" : target.error || "No reply"}</State></div>
              <div className="hz-event"><strong>{metric(target.latency_ms, " ms")}</strong><small>Jitter {metric(target.jitter_ms, " ms")}, loss {metric(target.packet_loss_percent, "%")}, {metric(target.packets_received)} of {metric(target.packets_sent)} packets</small></div></li>)}
            {latest?.peer_probe && record(latest.peer_probe) && <li><div><strong>{latest.peer_probe.target}</strong><small>Provider side</small></div>
              <div className="hz-event"><strong>{latest.peer_probe.reachable ? metric(latest.peer_probe.latency_ms, " ms") : "No reply"}</strong>{!latest.peer_probe.reachable && <small>Many providers filter these probes</small>}</div></li>}
          </ul>}
      </Section>

      <Section title="Restart" span={5} lead="Active sessions can drop for a moment.">
        <ul className="hz-rows is-tight">{services.map(service => <li key={service[0]}><div><strong>{service[1].replace(/^\S+ /, "")}</strong><small>{service[2]}</small></div>
          <button type="button" className="button secondary small" disabled={locked} aria-label={service[1]} onClick={() => void restart(service)}>{action === service[0] ? "Working" : service[3]}</button></li>)}</ul>
      </Section>

      <Setting icon="heart" title="Automatic recovery" tone={recoveryTone} value={recoveryName} action="Details" onOpen={() => setOpen("recovery")}>{recovery.data?.reason ?? "The state could not be read."}</Setting>
      <Setting icon="history" title="Interruptions" value={coverage?.available ? count(coverage.outages, "outage") : "Unknown"} action="Show" onOpen={() => setOpen("outages")}>In the last 30 days</Setting>
      <Setting icon="pin" title="Public address" value={live && latest?.link.local_ip || "Unavailable"} action="Show changes" onOpen={coverage?.public_ip_changes.length ? () => setOpen("addresses") : undefined}>
        {!coverage ? "Changes are not known." : coverage.public_ip_changes.length === 0 ? "No change recorded yet" : `${count(coverage.public_ip_changes.length, "change")} in the last 30 days`}</Setting>
    </div>

    {open === "targets" && <Targets onClose={close} />}
    {open === "recovery" && <RecoveryDetails recovery={recovery.data} attempts={events.data?.recovery_history_available ? events.data.recoveries : undefined} reconnects={live ? `${metric(latest?.reconnects_1h)} / ${metric(latest?.reconnects_24h)}` : "Unavailable"} onClose={close} />}
    {open === "outages" && <Interruptions events={events.data} error={Boolean(events.error)} onClose={close} />}
    {open === "addresses" && coverage && <Addresses changes={coverage.public_ip_changes} onClose={close} />}
  </div>;
}
