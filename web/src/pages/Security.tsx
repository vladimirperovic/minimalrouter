import DeviceLink from "../components/DeviceLink";
import DNSAlertNotice from "../components/DNSAlertNotice";
import ManagementAccess from "../components/ManagementAccess";
import PasswordChange from "../components/PasswordChange";
import TrustedNetworks from "../components/TrustedNetworks";
import TwoFactor from "../components/TwoFactor";
import { ago, count, moment } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { Notice, PageIndex, PageLink, Reading, Section, State, type Tone } from "../horizon/ui";
import { eventActor, eventText } from "../lib/events";
import { knownDevices } from "../lib/knownDevices";
import type { AuditEvent, AuditPage } from "../lib/logs";
import { useResource } from "../lib/useResource";

const HOUR = 3_600_000, DAY = 24 * HOUR;
type Counted = AuditPage & { matching_count: number };
const isPage = (value: unknown): value is Counted => Array.isArray((value as AuditPage | null)?.events) && Number.isFinite((value as AuditPage).matching_count);
const time = (event: AuditEvent) => Date.parse(event.timestamp);

/** Entries of the log about access. The router counts, so a long history does not have to travel here. */
function useSignIns() {
  // The path changes once an hour, not with every reading.
  const since = new Date(Math.floor(Date.now() / HOUR) * HOUR - 7 * DAY).toISOString();
  const path = (query: Record<string, string>) => `/api/v1/audit/events?${new URLSearchParams(query)}`;
  const options = { interval: 30_000, keep: true };
  return {
    recent: useResource(path({ category: "security", limit: "60" }), isPage, options),
    failed: useResource(path({ event_type: "auth.login_failed", since, limit: "1" }), isPage, options),
    refused: useResource(path({ category: "security", q: "_rejected", since, limit: "1" }), isPage, options),
    accepted: useResource(path({ event_type: "auth.login_succeeded", limit: "2" }), isPage, options),
  };
}
type SignIns = ReturnType<typeof useSignIns>;

/** The same entry many times in a row becomes one line. */
function runs(events: AuditEvent[]) {
  const lines: Array<{ event: AuditEvent; times: number; first: AuditEvent }> = [];
  for (const event of events) {
    const last = lines.at(-1);
    if (last && last.event.event_type === event.event_type && last.event.actor === event.actor && eventText(last.event).note === eventText(event).note) { last.times += 1; last.first = event; }
    else lines.push({ event, times: 1, first: event });
  }
  return lines;
}

function SignInHistory({ recent, failed, refused, accepted }: SignIns) {
  const { config, leases } = useRouter();
  const names = knownDevices(config, leases), unknown = recent.error || failed.error || refused.error || accepted.error;
  const who = (actor: string) => { const name = names.get(actor); return name ? <DeviceLink address={actor}>{name}</DeviceLink> : eventActor(actor); };

  return <Section icon="history" span={6} id="sec-sign-ins" title="Sign-ins and refusals" lead={<><p>Recent attempts to open the dashboard. <PageLink to="logs">Open the full log</PageLink>.</p></>}>
    {unknown && <Notice tone="bad">The log could not be read, so nothing is known about new sign-ins.{recent.data && " What you see is the last answer."}</Notice>}
    {recent.data && (recent.data.events.length === 0 ? <p className="hz-empty">Nothing has been noted yet.</p>
      : <ul className="hz-rows is-scrolling" aria-label="Latest security events" tabIndex={0}>{runs(recent.data.events).map(({ event, times, first }) => {
        const { name, note, tone } = eventText(event);
        return <li key={event.id}><div><State tone={tone}>{name}{times > 1 && <em className="hz-times">{count(times, "time")}</em>}</State>{note && <small>{note}</small>}</div>
          <div className="hz-event"><span>{moment(time(event))}</span><small>{times > 1 && `Since ${moment(time(first))}, `}{who(event.actor)}</small></div></li>;
      })}</ul>)}
  </Section>;
}

/** Protection without a switch, so that nobody has to look for one. */
function AlwaysOn() {
  const { config, system } = useRouter();
  const facts: Array<[name: string, note: string, state: string, tone: Tone]> = [
    ["Closed to the Internet", "Only the WireGuard port answers. Everything else that arrives unasked is dropped.", config.firewall.default_wan_input_policy === "drop" ? "On" : "Unknown", config.firewall.default_wan_input_policy === "drop" ? "good" : "warning"],
    ["Stateful firewall", "Answers come in only for connections that began inside.", config.firewall.stateful_firewall ? "On" : "Off", config.firewall.stateful_firewall ? "good" : "bad"],
    ["Encrypted dashboard", `Only HTTPS, on port ${config.system.https_port}.`, config.system.https_enabled ? "On" : "Off", config.system.https_enabled ? "good" : "bad"],
    ["Signed software", "An update without the signature of the project is refused.", system.update_trust_configured === false ? "No key" : system.update_trust_configured ? "On" : "Unknown", system.update_trust_configured ? "good" : "warning"],
    ["Changes that undo themselves", "A change that could cut you off returns on its own unless you confirm it.", "On", "good"],
    ["Log on the router", "Sign-ins and changes are written down here and sent nowhere.", "On", "good"],
  ];
  return <Section icon="protection" id="sec-always" title="Always on" lead={<><p>Review tunnel forwards under <PageLink to="firewall">Firewall</PageLink>.</p></>}>
    <ul className="hz-services" aria-label="Protection that is always on">{facts.map(([name, note, state, tone]) => <li key={name}><strong>{name}</strong><State tone={tone}>{state}</State><small>{note}</small></li>)}</ul>
  </Section>;
}

export default function Security() {
  const signIns = useSignIns();
  const { config, leases } = useRouter();
  const { failed, refused, accepted } = signIns, names = knownDevices(config, leases);
  const amount = ({ data, error }: SignIns["failed"]) => data ? data.matching_count.toLocaleString() : error ? "Unknown" : "Loading";
  const name = ({ actor }: AuditEvent) => names.get(actor) ?? eventActor(actor);
  const signIn = (event: AuditEvent | undefined) => event ? ago(time(event) / 1000) : accepted.data ? "None recorded" : accepted.error ? "Unknown" : "Loading";
  const [last, before] = accepted.data?.events ?? [], miss = failed.data?.events[0], fresh = Boolean(miss && Date.now() - time(miss) < DAY);
  const tone: Tone = !failed.data ? "neutral" : fresh ? "warning" : "good";

  return <div id="security">
    <PageScene tone={tone} lead={<p>Manage access and review recent sign-ins.</p>} facts={<>
      <Reading label="Refused requests" note="In 7 days, from other networks or websites">{amount(refused)}</Reading>
      <Reading label="Last sign-in" note={last && `From ${name(last)}`}>{signIn(last)}</Reading>
      <Reading label="The one before" note={before && `From ${name(before)}`}>{signIn(before)}</Reading>
      <Reading label="Opens from" note={count(config.trusted_networks.length, "trusted network")}>{config.system.management_access === "wireguard_only" ? "WireGuard only" : "LAN and WireGuard"}</Reading>
    </>}>
      <State tone={tone}>{!failed.data ? failed.error ? "Activity unknown" : "Reading the log" : fresh ? "Failed sign-in in the last day" : "No failed sign-in in the last day"}</State>
      <strong>{failed.data ? failed.data.matching_count.toLocaleString() : "–"} <small>failed in 7 days</small></strong>
      <p>{miss ? `The last one ${moment(time(miss))}` : failed.data ? "Nobody entered a wrong password" : "The log is not known"}</p>
    </PageScene>

    <div className="hz-page">
      <PageIndex items={[["sec-two-factor", "Two-factor sign-in"], ["sec-password", "Password"], ["sec-trusted", "Trusted networks"], ["sec-sign-ins", "Sign-ins"], ["sec-access", "Access"], ["sec-always", "Always on"]]} />
      <DNSAlertNotice />
      <TwoFactor />
      <PasswordChange />
      <TrustedNetworks />
      <SignInHistory {...signIns} />
      <ManagementAccess />
      <AlwaysOn />
    </div>
  </div>;
}
