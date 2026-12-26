import { useMemo, useState } from "react";
import ConnectionCheck from "../components/ConnectionCheck";
import FirewallActivitySetting, { packets, validActivity, type FirewallActivity } from "../components/FirewallActivityPanel";
import FirewallPresets from "../components/FirewallPresets";
import FirewallRulesEditor from "../components/FirewallRulesEditor";
import PortForwardsPanel from "../components/PortForwardsPanel";
import { clock, moment, words } from "../horizon/format";
import { Dialog } from "../horizon/Dialog";
import { lastDay, type Outline } from "../horizon/landscape";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { Notice, PageLink, Reading, Setting, State, type Tone } from "../horizon/ui";
import type { FirewallStatus } from "../lib/firewall";
import { useResource } from "../lib/useResource";

const TYPE = "firewall.transaction", HOUR = 3_600_000, HALF_HOUR = HOUR / 2;
type Change = { id: string; timestamp: string; event_type: string; details?: Record<string, string> | null };

const validStatus = (value: unknown): value is FirewallStatus => {
  const status = value as FirewallStatus | null;
  return !!status?.runtime && Array.isArray(status.rules) && Array.isArray(status.warnings ?? []);
};
const validChanges = (value: unknown): value is { events: Change[] } => Array.isArray((value as { events?: unknown } | null)?.events);

const outcome = (change: Change): [Tone, string] => { const state = change.details?.state; return state ? [state === "Committed" ? "good" : /fail|roll/i.test(state) ? "bad" : "neutral", words(state)] : ["neutral", "Recorded"]; };

/** What became of each change to the firewall. Who asked for it is in the logs. */
function RecentChanges() {
  const { config } = useRouter();
  const [open, setOpen] = useState(false);
  const { data, error } = useResource(`/api/v1/audit/events?event_type=${TYPE}&limit=20`, validChanges, { refresh: String(config.revision) });
  const changes = data?.events.filter(event => event?.event_type === TYPE) ?? [], latest = changes[0];
  return <>
    <Setting icon="history" title="Last change" value={error ? "Unavailable" : !data ? "Loading" : latest ? moment(new Date(latest.timestamp)) : "None yet"} action="Show changes" disabled={changes.length === 0} onOpen={() => setOpen(true)}>
      {latest && <State tone={outcome(latest)[0]}>{outcome(latest)[1]}</State>}</Setting>
    {open && <Dialog icon="history" title="Changes to the firewall" lead={<PageLink to="logs" onClick={() => setOpen(false)}>Open the logs</PageLink>} onClose={() => setOpen(false)}><div className="hz-dialog-body">
      <ol className="hz-rows is-tight" aria-label="Firewall changes">{changes.map(change => { const [tone, text] = outcome(change); return <li key={change.id}>
        <div><strong>{moment(new Date(change.timestamp))}</strong><small>Revision {change.details?.previous_revision || "unknown"} to {change.details?.candidate_revision || "unknown"}{change.details?.phase ? `, ${change.details.phase.replaceAll("_", " ")}` : ""}</small></div>
        <div className="hz-event"><State tone={tone}>{text}</State>{change.details?.transaction_id && <small><code>{change.details.transaction_id}</code></small>}</div></li>; })}</ol>
    </div></Dialog>}
  </>;
}

/** Blocked packets as a rate for an hour, so that the half hour that is still running can be compared. */
const packetOutline = (points: FirewallActivity["points"], now: number): Outline => ({
  ...lastDay(points.map(point => {
    const start = Date.parse(point.start), passed = Math.min(HALF_HOUR, Math.max(HALF_HOUR / 3, now - start));
    return { start, end: start + HALF_HOUR, value: point.samples > 0 ? point.blocked / passed * HOUR : null };
  }), now, "rest"),
  name: "Blocked", say: value => `${Math.round(value).toLocaleString()} an hour`, peak: "Most", quiet: 1,
  caption: "The mountains show blocked packets in the last 24 hours. Yesterday stands behind today.",
});

export default function Firewall() {
  const { config, runtime } = useRouter();
  const revision = String(config.revision);
  const status = useResource("/api/v1/firewall/status", validStatus, { refresh: revision });
  const activity = useResource("/api/v1/firewall/activity", validActivity, { refresh: revision });
  // A status of another revision says nothing about the saved rules.
  const current = status.data?.revision === config.revision ? status.data : null;
  const seen = current?.runtime.available === true, closed = seen && current.runtime.default_deny;
  const stuck = Boolean(current?.pending_transaction || current?.engine?.recovery_required || current?.engine?.apply_in_progress);
  const [tone, state]: [Tone, string] = !seen ? ["neutral", status.error ? "Not observed" : "Checking"] : closed ? ["good", "Protecting"] : ["bad", "Needs attention"];
  const { points } = activity.data ?? {};
  // Until the first reading there is nothing to draw. If it cannot be read, the page shows the traffic like the others.
  const outline = useMemo(() => points ? packetOutline(points, Date.now()) : activity.error ? undefined : null, [points, activity.error]);
  const measured = points?.some(point => point.samples > 0);
  const rules = config.firewall.custom_rules ?? [], forwards = config.firewall.port_forwards ?? [];
  const active = rules.filter(rule => rule.enabled).length, open = forwards.filter(rule => rule.enabled).length;
  const connections = runtime.available !== false && typeof runtime.conntrack_count === "number" ? runtime.conntrack_count : null;
  const at = current?.runtime.observed_at;

  return <div id="firewall">
    <PageScene tone={tone} outline={outline} lead={<p>What may pass, what is stopped, and every change made to it.</p>} facts={<>
      <Reading label="Unrequested traffic" note={seen ? at ? `Observed ${clock(Date.parse(at))}` : "Observed" : status.error || "Waiting for the router"}>{!seen ? "Not observed" : closed ? "Dropped" : "Not dropped"}</Reading>
      <Reading label="Open to the Internet" note={config.wireguard.enabled ? "Nothing else may start a connection" : "No port at all"}>{config.wireguard.enabled ? <PageLink to="wireguard">WireGuard</PageLink> : "Nothing"}</Reading>
      <Reading label="Your rules" note={rules.length > active ? `${rules.length - active} paused` : "None paused"}>{active} on</Reading>
      <Reading label="Tunnel forwards" note="Only through WireGuard">{open} on</Reading>
      <Reading label="Open connections" note="Tracked right now">{connections === null ? "Unavailable" : connections.toLocaleString()}</Reading>
    </>}>
      <State tone={tone}>{state}</State>
      {measured && activity.data ? <strong>{packets(activity.data.blocked)} <small>blocked in 24 hours</small></strong> : <strong>{active} <small>{active === 1 ? "own rule on" : "own rules on"}</small></strong>}
      <p>{!seen ? "Waiting for a reading of the running firewall" : current.runtime.revision_matches ? `Revision ${config.revision} is loaded` : `Revision ${config.revision} is not confirmed on the router yet`}</p>
    </PageScene>

    <div className="hz-page">
      {seen && !closed && <Notice tone="bad" title="The base policy is not what it should be">The router does not report that it drops everything unrequested. Open Logs, and restart the router if this stays.</Notice>}
      {stuck && <Notice tone="warning" title="Changes have to wait">Another change is being applied or needs your decision. Finish it first.</Notice>}

      <FirewallRulesEditor blocked={stuck} status={current} />
      <FirewallPresets blocked={stuck} />
      <PortForwardsPanel blocked={stuck} />
      <FirewallActivitySetting activity={activity.data} error={activity.error} />
      <ConnectionCheck />
      <RecentChanges />
    </div>
  </div>;
}
