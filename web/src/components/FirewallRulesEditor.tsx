import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { FirewallCustomRule } from "../api-types";
import { Dialog } from "../horizon/Dialog";
import { clock, count } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { Changes, Field, Fold, Icon, PowerSwitch, Section, Sign } from "../horizon/ui";
import { warningText } from "../lib/changeReview";
import { placeRule, ruleScope, rulesInOrder, ruleSentence, setRuleOrder, validateRule, type FirewallStatus } from "../lib/firewall";
import { knownDevices } from "../lib/knownDevices";
import { assertUnchanged, sameValue } from "../lib/network";
import { useReorder } from "../lib/useReorder";
import DeviceOptions from "./DeviceOptions";
import TablePager, { useTablePage } from "./TablePager";

type Target = "wan" | "all" | "router";
const blank: FirewallCustomRule = { id: "", name: "", direction: "forward", action: "deny", protocol: "tcp", src_ip: "", dst_port: 0, scope: "wan", enabled: true };
const hasPort = (protocol: string) => protocol === "tcp" || protocol === "udp";

function Editor({ rule, onClose }: { rule: FirewallCustomRule | null; onClose: () => void }) {
  const { config, locked, changePending, saving, applyConfig } = useRouter();
  const devices = useId();
  const [start] = useState(() => structuredClone(rule ?? blank));
  const [draft, setDraft] = useState(start);
  const [target, setTarget] = useState<Target>(ruleScope(start) as Target);
  const [error, setError] = useState("");
  const busy = locked || changePending, deny = draft.action === "deny";
  const wireguardOnly = config.system.management_access === "wireguard_only";
  const change = (next: Partial<FirewallCustomRule>) => { setDraft({ ...draft, ...next }); setError(""); };
  // The three destinations stand for the direction and the scope the router stores.
  const next: FirewallCustomRule = { ...draft, name: draft.name.trim(), src_ip: draft.src_ip?.trim(), dst_port: hasPort(draft.protocol) ? draft.dst_port : 0,
    direction: target === "router" ? "input" : "forward", scope: target === "router" ? undefined : target };

  function choose(action: "deny" | "allow") {
    change({ action });
    if (action === "deny" ? target === "router" : target === "all") setTarget("wan");
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const problem = validateRule(next, config);
    setError(problem);
    if (problem) return;
    const saved = await applyConfig(latest => {
      const rules = latest.firewall.custom_rules ??= [];
      if (!rule) { placeRule(latest, { ...next, id: `rule-${crypto.randomUUID()}` }); return; }
      const index = rules.findIndex(item => item.id === rule.id);
      assertUnchanged(rule, rules[index]);
      if (next.action === rule.action && next.direction === rule.direction) rules[index] = next; else placeRule(latest, next);
    }, rule ? "Firewall rule updated." : "Firewall rule added.");
    if (saved) onClose();
  }
  async function remove() {
    if (busy || !rule) return;
    if (await applyConfig(latest => {
      assertUnchanged(rule, latest.firewall.custom_rules?.find(item => item.id === rule.id));
      latest.firewall.custom_rules = latest.firewall.custom_rules.filter(item => item.id !== rule.id);
    }, "Firewall rule removed.")) onClose();
  }

  return <Dialog icon={deny ? "stop" : "pass"} title={rule ? rule.name : "Add a rule"} lead="For new connections from your local network." busy={saving} onClose={onClose}>
    <form aria-label={rule ? "Edit firewall rule" : "New firewall rule"} data-unsaved={!sameValue(draft, start) || target !== ruleScope(start)} onSubmit={event => void save(event)}>
      <div className="hz-dialog-body">
        <fieldset className="hz-group-fields" disabled={busy}>
          <Field label="Rule name"><input value={draft.name} required maxLength={64} autoComplete="off" onChange={event => change({ name: event.target.value })} placeholder="Block outbound service" /></Field>
          <div className="hz-choice is-half" role="radiogroup" aria-label="Action">{(["deny", "allow"] as const).map(action => <label key={action}>
            <input type="radio" name="rule-action" checked={draft.action === action} onChange={() => choose(action)} />{action === "deny" ? "Block" : "Allow"}</label>)}</div>
          <div className="hz-fields">
            <Field label="Protocol"><select value={draft.protocol} onChange={event => change({ protocol: event.target.value })}>
              <option value="tcp">TCP</option><option value="udp">UDP</option><option value="icmp">ICMP (ping)</option><option value="any">Everything</option></select></Field>
            <Field label="Destination port"><input type="number" min={1} max={65535} required={hasPort(draft.protocol)} disabled={!hasPort(draft.protocol)} value={hasPort(draft.protocol) && draft.dst_port || ""}
              onChange={event => change({ dst_port: Number(event.target.value) })} placeholder={hasPort(draft.protocol) ? "443" : "Not applicable"} /></Field>
            <Field label="From" hint="Empty means every device."><input value={draft.src_ip ?? ""} list={devices} autoComplete="off" onChange={event => change({ src_ip: event.target.value })} placeholder="Every device" /></Field>
            <Field label="To"><select value={target} onChange={event => { setTarget(event.target.value as Target); setError(""); }}>
              <option value="wan">The Internet</option>
              {deny ? <option key="all" value="all">Everything outside the local network</option> : <option key="router" value="router" disabled={wireguardOnly}>This router</option>}</select></Field>
          </div>
          <DeviceOptions id={devices} />
        </fieldset>
        <p className="hz-sentence" role="status">{ruleSentence(next)}</p>
        <p className="hz-hint">{deny ? target === "all" ? "Tunnels and isolated networks are included." : "The router itself always stays reachable, so nobody can be locked out."
          : target === "wan" ? "An exception from the blocks below it, so it goes to the top of the list. Device schedules still apply."
            : "Opens a port of this router for the local network. The dashboard and SSH still accept trusted networks only."}{!deny && wireguardOnly && " Rules for the router itself are off while it is managed through WireGuard only."}</p>
        {error && <p className="hz-error" role="alert">{error}</p>}
      </div>
      <footer>{rule && <button type="button" className="button quiet is-bad" disabled={busy} onClick={() => void remove()}>Delete rule</button>}
        <span className="hz-spacer" /><button type="button" className="button secondary" onClick={onClose}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy}>{saving ? "Reviewing" : "Review rule"}</button></footer>
    </form>
  </Dialog>;
}

/** The part of the policy that nobody can move. */
const Fixed = ({ title, children }: { title: string; children: ReactNode }) => <div className="hz-order-fixed"><Icon name="lock" /><div><strong>{title}</strong><small>{children}</small></div></div>;

/** The rules this household added to the built-in policy, in the order in which they decide. */
export default function FirewallRulesEditor({ blocked, status }: { blocked: boolean; status: FirewallStatus | null }) {
  const { config, leases, locked, changePending, applyConfig } = useRouter();
  const saved = rulesInOrder(config), savedOrder = saved.map(rule => rule.id);
  const heading = useRef<HTMLHeadingElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [draft, setDraft] = useState<string[] | null>(null);
  const [answer, setAnswer] = useState("");
  const busy = blocked || locked || changePending;
  // A draft order only makes sense for exactly the rules it was made for.
  const order = draft && draft.length === saved.length && draft.every(id => savedOrder.includes(id)) ? draft : savedOrder;
  const changed = !sameValue(order, savedOrder);
  const rules = order.map(id => saved[savedOrder.indexOf(id)]);
  const names = knownDevices(config, leases);
  const nameOf = (rule: FirewallCustomRule) => { const name = names.get(rule.src_ip ?? ""); return name ? `${name} (${rule.src_ip})` : rule.src_ip === config.lan.cidr ? "every device on the local network" : ""; };
  const counters = new Map(status?.rules.map(rule => [rule.id, rule]));
  const edited = open ? saved.find(rule => rule.id === open) ?? null : null;
  const searching = filter !== "all" || query.trim() !== "";
  const matches = rules.filter(rule => (filter === "all" || (filter === "paused" ? !rule.enabled : rule.enabled && rule.action === filter))
    && [rule.name, nameOf(rule), ruleSentence(rule)].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const { visible, pager } = useTablePage(matches);
  const movable = !searching && !busy && rules.length > 1;

  function move(id: string, to: number) {
    const place = Math.max(0, Math.min(order.length - 1, pager.start + to)), next = order.filter(item => item !== id);
    if (order.indexOf(id) === place) return;
    next.splice(place, 0, id);
    setDraft(next);
    pager.setPage(Math.floor(place / 25));
    setAnswer(`${saved[savedOrder.indexOf(id)].name} is now number ${place + 1} of ${order.length}.`);
  }
  const { list, held, handle } = useReorder(visible.map(rule => rule.id), move);

  async function applyOrder(event: FormEvent) {
    event.preventDefault();
    if (busy || !changed) return;
    if (await applyConfig(next => { assertUnchanged(savedOrder, rulesInOrder(next).map(rule => rule.id)); setRuleOrder(next, order); }, "New rule order applied.")) setDraft(null);
  }
  const toggle = (rule: FirewallCustomRule) => void applyConfig(next => {
    const selected = next.firewall.custom_rules?.find(item => item.id === rule.id);
    assertUnchanged(rule, selected);
    if (selected) selected.enabled = !rule.enabled;
  }, `Rule ${rule.name} ${rule.enabled ? "paused" : "turned on"}.`);

  return <Section id="firewall-rules" title="Rules" headingRef={heading} lead={saved.length > 1 && "The first rule that matches decides. Drag a rule to give it more weight."}
    action={<button type="button" className="button primary" disabled={busy} onClick={event => { event.currentTarget.focus(); setOpen(""); }}><Icon name="plus" />Add a rule</button>}>
    {saved.length > 5 && <div className="hz-toolbar">
      <label className="hz-search"><Icon name="search" /><input type="search" aria-label="Search firewall rules" placeholder="Name, device or port" value={query} onChange={event => { setQuery(event.target.value); pager.setPage(0); }} /></label>
      <select aria-label="Filter firewall rules" value={filter} onChange={event => { setFilter(event.target.value); pager.setPage(0); }}>
        <option value="all">All rules</option><option value="deny">Blocking</option><option value="allow">Allowing</option><option value="paused">Paused</option></select>
      <span role="status">{matches.length === saved.length ? count(saved.length, "rule") : `${matches.length} of ${count(saved.length, "rule")}`}</span>
    </div>}
    <form className="hz-policy" data-unsaved={changed} onSubmit={event => void applyOrder(event)}>
      <Fixed title="Before your rules">Forged and broken packets are dropped. Device schedules and pauses apply.</Fixed>
      {visible.length === 0 ? <p className="hz-empty">{saved.length ? "No rule matches." : "No rules of your own. The built-in policy protects the network by itself."}</p>
        : <ol className="hz-order" ref={list} aria-label="Firewall rules">{visible.map(rule => {
          const counter = counters.get(rule.id), place = order.indexOf(rule.id) + 1;
          return <li key={rule.id} data-row={rule.id} aria-label={rule.name} className={[held === rule.id && "is-held", !rule.enabled && "is-paused"].filter(Boolean).join(" ") || undefined}>
            <span className="hz-place">{movable && <button type="button" className="hz-grip" aria-label={`Move ${rule.name}, number ${place} of ${order.length}`} title="Drag, or press the up and down arrow keys" {...handle(rule.id)}><Icon name="grip" /></button>}<span>{place}</span></span>
            <Sign icon={rule.action === "deny" ? "stop" : "pass"} tone={rule.enabled ? "good" : "off"} />
            <div className="hz-deed-text"><button type="button" className="hz-row-open" aria-label={`Edit ${rule.name}`} disabled={busy} onClick={event => { event.currentTarget.focus({ preventScroll: true }); setOpen(rule.id); }}>{rule.name}</button>
              <small>{ruleSentence(rule, nameOf(rule))}</small></div>
            {rule.enabled && <p className="hz-event"><span>{counter?.packets == null ? "Not counted" : count(counter.packets, "packet")}</span>
              {counter?.last_increase_observed_at && <small>Last at {clock(Date.parse(counter.last_increase_observed_at))}</small>}</p>}
            <PowerSwitch label={`Rule ${rule.name}`} checked={rule.enabled} disabled={busy} onChange={() => toggle(rule)} />
            <Icon name="arrow" />
          </li>;
        })}</ol>}
      <Fixed title="After your rules">Answers, your own devices and WireGuard pass. Everything else is dropped.</Fixed>
      <p className="sr-only" role="status">{answer}</p>
      <Changes amount={changed ? 1 : 0} text="New order, not applied yet" busy={busy} onUndo={() => { setDraft(null); setAnswer(""); }} />
    </form>
    <TablePager label="Firewall rule pages" heading={heading} pager={pager} />
    {!!status?.warnings.length && <Fold summary="Notes about these rules" note={count(status.warnings.length, "note")}><ul className="hz-bullets">{status.warnings.map((warning, i) => <li key={i}>{warningText(warning)}</li>)}</ul></Fold>}
    {open !== null && (open === "" || edited) && <Editor key={open} rule={edited} onClose={() => setOpen(null)} />}
  </Section>;
}
