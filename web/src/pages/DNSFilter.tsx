import { useEffect, useState, type FormEvent } from "react";
import DNSAlertNotice from "../components/DNSAlertNotice";
import DeviceSchedules from "../components/DeviceSchedules";
import DomainCheck from "../components/DomainCheck";
import UnfilteredDevices from "../components/UnfilteredDevices";
import { Dialog } from "../horizon/Dialog";
import { clock, count, moment, words } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { Changes, Field, Icon, Notice, PageLink, Reading, Section, Setting, State, Tile, type IconName, type Tone } from "../horizon/ui";
import { dnsCategories, normalizedException, sameDNSPolicy, type DNSOperation, type DNSStatus } from "../lib/dnsProtection";
import { dnsEnforcementState, setDNSEnforcement } from "../lib/firewall";
import { assertUnchanged } from "../lib/network";
import { useDNSProtection, type DNSProtectionControl } from "../lib/useDNSProtection";
import { useResource } from "../lib/useResource";

const SHORT = 6;
const phases: Record<string, string> = {
  queued: "Waiting to start", preparing: "Checking the current policy", downloading: "Downloading lists", applying: "Applying and checking the resolver", verified: "Resolver verified",
  interrupted: "Interrupted, please check", outcome_unknown: "Checking the outcome", recovery_required: "Recovery required",
};
const signs: Record<string, IconName> = { threats: "bug", ads: "megaphone", adult: "hidden", gambling: "dice", bypass: "mask" };
const at = (epoch: number | undefined) => epoch ? moment(epoch * 1000) : "";
const isHistory = (value: unknown): value is { operations: DNSOperation[] } => Array.isArray((value as { operations?: unknown } | null)?.operations);

function stateOf(status: DNSStatus | null, failed: boolean): [Tone, string] {
  if (failed) return ["neutral", "Status unavailable"];
  if (!status) return ["neutral", "Checking"];
  if (status.updating) return ["neutral", "Updating protection"];
  if (status.health_checking) return ["neutral", "Checking the resolver"];
  return status.healthy ? ["good", "Resolver verified"] : status.applied_at ? ["warning", "Verification needed"] : ["neutral", "Ready to configure"];
}

function Categories({ control }: { control: DNSProtectionControl }) {
  const { readOnly } = useRouter();
  const { policy, status, conflict } = control, off = control.busy || readOnly || conflict || Boolean(status?.blockers.length);
  return <Section id="dns-categories" title="What to filter" lead="A blocked name gets no answer, so the page never opens. This counts for every device.">
    <ul className="hz-tiles">{dnsCategories.map(({ id, label, detail }) => {
      const list = status?.lists.find(item => item.category === id);
      return <li key={id}><Tile icon={signs[id]} title={label} aria-label={label} note={detail} meta={list?.updated_at ? count(list.entries, "name") : undefined} checked={Boolean(policy?.categories[id])} disabled={off}
        onChange={event => policy && control.edit({ ...policy, categories: { ...policy.categories, [id]: event.target.checked } })} /></li>;
    })}</ul>
    {status?.blockers.map(blocker => <Notice key={blocker} tone="warning">{blocker}</Notice>)}
  </Section>;
}

function Exceptions({ control }: { control: DNSProtectionControl }) {
  const { readOnly } = useRouter();
  const { policy, conflict } = control, busy = control.busy || readOnly, exceptions = policy?.exceptions ?? [];
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const matches = exceptions.filter(entry => `${entry.domain} ${entry.reason ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()));

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!policy || busy) return;
    const form = new FormData(event.currentTarget);
    try {
      const domain = normalizedException(String(form.get("domain") ?? ""));
      if (exceptions.some(entry => entry.domain === domain)) throw new Error("This domain is already allowed.");
      if (exceptions.length >= 200) throw new Error("The limit is 200 exceptions.");
      control.edit({ ...policy, exceptions: [...exceptions, { domain, reason: String(form.get("reason") ?? "").trim() }] });
      setError("");
      event.currentTarget.reset();
    } catch (e) { setError((e as Error).message); }
  }

  return <Section id="dns-exceptions" title="Always allowed" span={6} lead="These domains and everything under them. Device schedules still apply.">
    <form onSubmit={add}><div className="hz-adder is-double">
      <Field label="Domain to allow"><input name="domain" required maxLength={253} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="school.example.com" disabled={busy} /></Field>
      <Field label="Reason (optional)"><input name="reason" maxLength={200} autoComplete="off" placeholder="School" disabled={busy} /></Field>
      <button type="submit" className="button secondary" aria-label="Add exception" disabled={busy || conflict || exceptions.length >= 200}>Add</button></div>
      {error && <p className="hz-error" role="alert">{error}</p>}</form>
    {exceptions.length > SHORT && <label className="hz-search"><Icon name="search" /><input type="search" aria-label="Search exceptions" placeholder="Domain or reason" value={query} onChange={event => { setQuery(event.target.value); setAll(false); }} /></label>}
    {matches.length > 0 ? <ul className="hz-rows is-tight" aria-label="Allowed domains">{matches.slice(0, all ? undefined : SHORT).map(entry => <li key={entry.domain}><div><strong>{entry.domain}</strong>{entry.reason && <small>{entry.reason}</small>}</div>
      <button type="button" className="hz-round" disabled={busy || conflict} aria-label={`Remove exception ${entry.domain}`} onClick={() => policy && control.edit({ ...policy, exceptions: exceptions.filter(item => item.domain !== entry.domain) })}><Icon name="close" /></button></li>)}</ul>
      : <p className="hz-hint">{exceptions.length ? "No exception matches this search." : "No exceptions yet."}</p>}
    {matches.length > SHORT && !all && <button type="button" className="hz-link" onClick={() => setAll(true)}>Show all {matches.length}</button>}
  </Section>;
}

/** Categories and exceptions wait in one draft. Its bar stays in view until they are applied together. */
function DraftBar({ control }: { control: DNSProtectionControl }) {
  const { readOnly } = useRouter();
  const { draft, status, conflict, pending, notice } = control;
  const busy = control.busy || readOnly, blocked = Boolean(status?.blockers.length), saved = status?.policy;
  const operation = pending?.id && status?.operation?.id !== pending.id ? undefined : status?.operation;
  const running = Boolean(pending || status?.updating), problem = control.error || status?.error || "";
  const changes = draft && saved ? dnsCategories.filter(({ id }) => Boolean(draft.categories[id]) !== Boolean(saved.categories[id])).length
    + draft.exceptions.filter(entry => !saved.exceptions.some(item => item.domain === entry.domain)).length + saved.exceptions.filter(entry => !draft.exceptions.some(item => item.domain === entry.domain)).length : 0;
  const close = <button type="button" className="hz-round" aria-label="Dismiss" onClick={control.dismiss}><Icon name="close" /></button>;
  if (!running && !problem && !draft && !notice) return null;

  return <form className="hz-floating" onSubmit={event => { event.preventDefault(); void control.apply("policy"); }}>
    {running ? <div className="hz-changes is-long"><progress aria-hidden="true" /><span role="status"><b>{phases[operation?.phase ?? ""] ?? "Checking the requested change"}</b>{control.statusError ? "The request was accepted, but its outcome is not confirmed yet. Your changes are kept." : notice || "The protection you have now stays until the new one is verified."}</span></div>
      : problem ? <div className="hz-changes is-long is-bad"><span role="alert"><b>The DNS change needs attention</b>{problem}</span>
        {draft ? <><button type="button" className="button quiet small" onClick={control.discard}>Undo</button><button type="submit" className="button primary small" disabled={busy || conflict || blocked}>Apply protection</button></> : control.error && close}</div>
        : draft ? conflict ? <div className="hz-changes is-long is-bad"><span role="alert"><b>A newer policy is active</b>Another session changed it. Undo your draft to load the current one.</span><button type="button" className="button secondary small" onClick={control.discard}>Undo</button></div>
          : <Changes amount={Math.max(1, changes)} label="Apply protection" busy={busy || blocked || sameDNSPolicy(draft, saved ?? draft)} onUndo={control.discard} />
          : <div className="hz-changes is-long is-good"><span role="status"><b>Protection updated</b>{notice}</span>{close}</div>}
  </form>;
}

/** Filters and schedules see only lookups that reach this router. One switch makes them binding. */
function Enforcement({ inUse }: { inUse: boolean }) {
  const { config, locked, changePending, applyConfig } = useRouter();
  const rules = config.firewall.custom_rules ?? [], state = dnsEnforcementState(rules), on = state === "Active", busy = locked || changePending;
  const set = (enforced: boolean) => void applyConfig(next => {
    assertUnchanged(rules, next.firewall.custom_rules ?? []);
    setDNSEnforcement(next, enforced);
  }, enforced ? "Every device now has to use the DNS of this router." : "Devices may use other DNS servers again.");

  return <Setting id="dns-enforcement" icon="lock" span={12} tone={on ? "good" : state === "Partial" || inUse ? "warning" : "off"} title="No way around it" value="Every device must use this DNS"
    power={{ label: "Every device must use this DNS", checked: on, disabled: busy, onChange: () => set(!on) }}>
    {state === "Partial" ? <>Only partly on: some of its rules are paused or were changed by hand. <button type="button" className="hz-link" disabled={busy} onClick={() => set(true)}>Turn all of it on</button></>
      : on ? "Other DNS servers are blocked. DNS over HTTPS and VPNs look like ordinary web traffic and can still pass." : inUse ? "Now a device with another DNS server, such as 8.8.8.8, skips the filters and schedules." : "Blocks other DNS servers, so filters and schedules cannot be skipped."}
  </Setting>;
}

function Lists({ control }: { control: DNSProtectionControl }) {
  const { config, readOnly } = useRouter();
  const [open, setOpen] = useState(false);
  const { status, draft } = control;
  const now = status?.router_time ? Date.parse(status.router_time) / 1000 : Date.now() / 1000;
  const waiting = Boolean(status?.refresh_allowed_at && status.refresh_allowed_at > now);
  const used = status?.lists.filter(list => status.policy.categories[list.category]) ?? [], newest = Math.max(0, ...used.map(list => list.updated_at));
  const old = (list: DNSStatus["lists"][number]) => list.updated_at > 0 && now - list.updated_at > 86400, stale = used.some(list => list.error || old(list));

  return <>
    <Setting id="dns-lists" icon="list" tone={stale ? "warning" : undefined} title="Lists" value={!status ? "Unknown" : newest ? `Renewed ${clock(newest * 1000)}` : "Not downloaded yet"} action="Show" disabled={!status} onOpen={() => setOpen(true)}>
      {stale ? "One of them needs attention" : status?.next_refresh_at ? `Next ${at(status.next_refresh_at)}` : "Renewed once a day while one is on"}</Setting>
    {open && status && <Dialog icon="list" title="Lists" lead="Public lists by HaGeZi. The installed version stays if a download fails." onClose={() => setOpen(false)}>
      <div className="hz-dialog-body">
        <ul className="hz-rows is-tight">{status.lists.map(list => {
          const on = Boolean(status.policy.categories[list.category]);
          return <li key={list.category}><div><strong>{list.label}</strong><small>{list.updated_at ? `${count(list.entries, "name")}, ${at(list.updated_at)}` : "Not downloaded yet"}. <a className="hz-link" href={list.url} target="_blank" rel="noreferrer" aria-label={`Source of the list ${list.label}`}>Source</a></small>
            {on && (list.error || old(list)) && <small className="hz-changed">{list.error || "Older than a day. The installed version is still used."}</small>}</div>
            <State tone={!on ? "off" : list.error || old(list) ? "warning" : "good"}>{on ? "In use" : "Off"}</State></li>;
        })}
          <li><div><strong>Built-in list</strong><small>A few ads and trackers. It comes with the firmware and is on together with the schedules.</small></div><State tone={config.adguard.enabled ? "good" : "off"}>{config.adguard.enabled ? "In use" : "Off"}</State></li></ul>
        <p className="hz-hint">What is in no list is looked up at {config.dhcp.dns_servers.join(" and ")}. <PageLink to="network" place="resolvers" onClick={() => setOpen(false)}>Change the DNS servers</PageLink></p>
      </div>
      <footer><span className="hz-hint">{waiting ? `Possible again after ${at(status.refresh_allowed_at)}` : draft ? "Apply or undo your changes first" : used.length === 0 ? "No list is in use" : ""}</span><span className="hz-spacer" />
        <button type="button" className="button primary" disabled={control.busy || readOnly || Boolean(draft) || used.length === 0 || waiting || status.blockers.length > 0} onClick={() => void control.apply("refresh")}>Refresh lists</button></footer>
    </Dialog>}
  </>;
}

const outcome = (operation: DNSOperation) => <State tone={operation.state === "completed" ? "good" : operation.state === "running" ? "neutral" : "bad"}>{words(operation.state)}</State>;
const deed = (operation: DNSOperation) => operation.kind === "refresh" ? "Lists refreshed" : "Policy changed";

/** What became of each new policy and each renewal of the lists. */
function RecentChanges({ control }: { control: DNSProtectionControl }) {
  const [open, setOpen] = useState(false);
  const { data, error } = useResource("/api/v1/dns-filter/operations", isHistory, { refresh: String(control.status?.operation?.updated_at), interval: control.pending || control.status?.updating ? 3000 : 0 });
  const latest = data?.operations[0];
  return <>
    <Setting icon="history" title="Last change" value={error ? "Unavailable" : !data ? "Loading" : latest ? moment(new Date(latest.started_at)) : "None yet"} action="Show changes" disabled={!latest} onOpen={() => setOpen(true)}>
      {latest && outcome(latest)}</Setting>
    {open && data && <Dialog icon="history" title="Changes to the DNS filter" onClose={() => setOpen(false)}><div className="hz-dialog-body">
      <ol className="hz-rows is-tight" aria-label="DNS changes">{data.operations.map(operation => <li key={operation.id}><div><strong>{deed(operation)}</strong>
        <small>{moment(new Date(operation.started_at))}, revision {operation.base_revision}{operation.applied_revision ? ` to ${operation.applied_revision}` : ""}</small>{operation.error && <small className="hz-changed">{operation.error}</small>}</div>
        <div className="hz-event">{outcome(operation)}<small>{phases[operation.phase] ?? words(operation.phase)}</small></div></li>)}</ol>
    </div></Dialog>}
  </>;
}

export default function DNSFilter() {
  const { config } = useRouter();
  const control = useDNSProtection(true);
  const { status, statusError, observedAt, policy, refresh } = control;
  useEffect(() => { refresh(); }, [config.revision, refresh]);
  const [tone, state] = stateOf(status, Boolean(statusError));
  const active = status ? dnsCategories.filter(category => status.policy.categories[category.id]).length : null;
  const schedules = config.adguard.enabled ? (config.adguard.device_profiles as Array<{ enabled: boolean }> | undefined)?.filter(profile => profile.enabled).length ?? 0 : 0;
  const enforcement = dnsEnforcementState(config.firewall.custom_rules ?? []);
  const allowed = (domain: string) => policy?.exceptions.some(entry => domain === entry.domain || domain.endsWith(`.${entry.domain}`)) ?? true;

  return <div id="dns-filter">
    <PageScene tone={tone} lead={<p>Which names are looked up, for whom, and when.</p>} facts={<>
      <Reading label="Names in the lists" note="Blocked for every device">{status ? status.domains.toLocaleString() : "Unknown"}</Reading>
      <Reading label="Always allowed" note="Domains that pass the lists">{status ? status.policy.exceptions.length : "Unknown"}</Reading>
      <Reading label="Device schedules" note={schedules ? "Limits for some devices" : "No device is limited"}>{schedules ? `${schedules} on` : "None"}</Reading>
      <Reading label="Can be skipped" note={enforcement === "Active" ? "Every device must use this DNS" : enforcement === "Partial" ? "Only partly enforced" : "A device can choose another DNS"}>{enforcement === "Active" ? "No" : enforcement === "Partial" ? "Partly" : "Yes"}</Reading>
    </>}>
      <State tone={tone}>{state}</State>
      {active === null ? <p className="hz-hostname">Waiting for the router</p> : <strong>{active} <small>of {dnsCategories.length} categories on</small></strong>}
      <p>{status ? <>Policy revision {status.policy.revision}{status.applied_at ? `, applied ${at(status.applied_at)}` : ""}</> : "The policy has not been read yet"}</p>
      <button type="button" className="button secondary small" disabled={control.saving} onClick={refresh}>Refresh status</button>
    </PageScene>

    <div className="hz-page">
      {statusError && <Notice tone="bad" title="The router did not answer" action={<button type="button" className="button secondary small" onClick={refresh}>Try again</button>}>{statusError}{observedAt > 0 && ` You see the policy as it was at ${clock(observedAt)}.`}</Notice>}
      <DNSAlertNotice />

      <Categories control={control} />
      <Enforcement inUse={Boolean(active || schedules)} />
      <DeviceSchedules status={status} />
      <DomainCheck status={status} disabled={control.busy} refresh={refresh}
        onAllow={policy && !control.conflict ? domain => { if (!allowed(domain)) control.edit({ ...policy, exceptions: [...policy.exceptions, { domain, reason: "" }] }); } : undefined} allowed={allowed} />
      <Exceptions control={control} />
      <UnfilteredDevices />
      <Lists control={control} />
      <RecentChanges control={control} />
    </div>
    <DraftBar control={control} />
  </div>;
}
