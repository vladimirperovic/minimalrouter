import { useId, useState, type FormEvent } from "react";
import type { PortForwardRule } from "../api-types";
import { Dialog } from "../horizon/Dialog";
import { useRouter } from "../horizon/router";
import { Field, Icon, Notice, PageLink, Row, Section } from "../horizon/ui";
import { forwardProblem } from "../lib/firewall";
import { knownDevices } from "../lib/knownDevices";
import { assertUnchanged, sameValue } from "../lib/network";
import DeviceOptions from "./DeviceOptions";

const protocols: Record<string, string> = { tcp: "TCP", udp: "UDP", both: "TCP and UDP" };

function Editor({ rule, tunnel, onClose }: { rule: PortForwardRule | null; tunnel: string; onClose: () => void }) {
  const { config, locked, changePending, saving, applyConfig } = useRouter();
  const devices = useId();
  const [start] = useState({ name: rule?.name ?? "", protocol: rule?.protocol ?? "tcp", from: String(rule?.external_port ?? ""), device: rule?.internal_ip ?? "", to: String(rule?.internal_port ?? "") });
  const [draft, setDraft] = useState(start);
  const [error, setError] = useState("");
  const { name, protocol, from, device, to } = draft, busy = locked || changePending;
  const change = (next: Partial<typeof draft>) => { setDraft({ ...draft, ...next }); setError(""); };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const next: PortForwardRule = { id: rule?.id ?? `pf-${crypto.randomUUID()}`, name: name.trim(), protocol, external_port: Number(from), internal_ip: device.trim(), internal_port: Number(to || from), enabled: rule?.enabled ?? true };
    const problem = forwardProblem(next, config);
    setError(problem);
    if (problem) return;
    const saved = await applyConfig(latest => {
      const rules = latest.firewall.port_forwards ??= [];
      if (!rule) { rules.push(next); return; }
      const index = rules.findIndex(item => item.id === rule.id);
      assertUnchanged(rule, rules[index]);
      rules[index] = next;
    }, rule ? "Tunnel forward updated." : "Tunnel forward added.");
    if (saved) onClose();
  }
  async function remove() {
    if (busy || !rule) return;
    if (await applyConfig(latest => {
      assertUnchanged(rule, latest.firewall.port_forwards?.find(item => item.id === rule.id));
      latest.firewall.port_forwards = latest.firewall.port_forwards.filter(item => item.id !== rule.id);
    }, "Tunnel forward removed.")) onClose();
  }

  return <Dialog icon="tunnel" title={rule ? rule.name : "Add a tunnel forward"} lead="A port on the tunnel address that leads to a device at home." busy={saving} onClose={onClose}>
    <form aria-label={rule ? "Edit tunnel forward" : "New tunnel forward"} data-unsaved={!sameValue(draft, start)} onSubmit={event => void save(event)}>
      <div className="hz-dialog-body">
        <fieldset className="hz-group-fields" disabled={busy}><div className="hz-fields">
          <Field label="Rule name"><input value={name} required maxLength={64} autoComplete="off" onChange={event => change({ name: event.target.value })} placeholder="Photo server" /></Field>
          <Field label="Protocol"><select value={protocol} onChange={event => change({ protocol: event.target.value })}>{Object.entries(protocols).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
          <Field label="Tunnel port"><input type="number" min={1} max={65535} required value={from} onChange={event => change({ from: event.target.value })} placeholder="8080" /></Field>
          <Field label="LAN destination"><input value={device} list={devices} required autoComplete="off" onChange={event => change({ device: event.target.value })} placeholder={config.lan.ip_address.replace(/\d+$/, "50")} /></Field>
          <Field label="Service port" hint="Empty means the same port."><input type="number" min={1} max={65535} value={to} onChange={event => change({ to: event.target.value })} placeholder={from || "80"} /></Field>
        </div><DeviceOptions id={devices} /></fieldset>
        <p className="hz-sentence"><code>{tunnel}:{from || "port"}</code> leads to <code>{device || "device"}:{to || from || "port"}</code></p>
        {error && <p className="hz-error" role="alert">{error}</p>}
      </div>
      <footer>{rule && <button type="button" className="button quiet is-bad" disabled={busy} onClick={() => void remove()}>Delete forward</button>}
        <span className="hz-spacer" /><button type="button" className="button secondary" onClick={onClose}>Cancel</button>
        <button type="submit" className="button primary" disabled={busy}>{saving ? "Saving" : rule ? "Save forward" : "Add forward"}</button></footer>
    </form>
  </Dialog>;
}

/** Ports on the tunnel address. They are never opened towards the Internet. */
export default function PortForwardsPanel({ blocked }: { blocked: boolean }) {
  const { config, leases, locked, changePending, applyConfig, setError } = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const rules = config.firewall.port_forwards ?? [], on = config.wireguard.enabled;
  const tunnel = config.wireguard.address.split("/")[0] || "tunnel address";
  const names = knownDevices(config, leases);
  const busy = blocked || locked || changePending;
  const edited = open ? rules.find(rule => rule.id === open) ?? null : null;

  function toggle(rule: PortForwardRule) {
    const problem = rule.enabled ? "" : forwardProblem({ ...rule, enabled: true }, config);
    if (problem) { setError(`${rule.name} cannot be turned on yet. ${problem}`); return; }
    void applyConfig(next => {
      const selected = next.firewall.port_forwards?.find(item => item.id === rule.id);
      assertUnchanged(rule, selected);
      if (selected) selected.enabled = !rule.enabled;
    }, `Tunnel forward ${rule.name} ${rule.enabled ? "paused" : "turned on"}.`);
  }

  return <Section id="tunnel-forwards" title="Tunnel forwards" lead="Open only to devices that come in through WireGuard, never to the Internet."
    action={<button type="button" className="button secondary" disabled={busy || !on} onClick={event => { event.currentTarget.focus(); setOpen(""); }}><Icon name="plus" />Add a forward</button>}>
    {!on && <Notice title="WireGuard is off">Forwards work only through the tunnel. <PageLink to="wireguard">Turn on WireGuard</PageLink></Notice>}
    {rules.length === 0 ? <p className="hz-empty">None yet. Remote devices already reach your network through WireGuard. A forward gives one service a short, fixed address.</p>
      : <ul className="hz-deeds">{rules.map(rule => <Row key={rule.id} icon="tunnel" tone={rule.enabled && on ? "good" : "off"} title={rule.name} openLabel={`Edit ${rule.name}`} disabled={busy} onOpen={() => setOpen(rule.id)}
        note={<><code>{tunnel}:{rule.external_port}</code> leads to {names.has(rule.internal_ip) && `${names.get(rule.internal_ip)}, `}<code>{rule.internal_ip}:{rule.internal_port}</code>, {protocols[rule.protocol] ?? rule.protocol.toUpperCase()}</>}
        power={{ label: `Forward ${rule.name}`, checked: rule.enabled, disabled: busy, onChange: () => toggle(rule) }} />)}</ul>}
    {open !== null && (open === "" || edited) && <Editor key={open} rule={edited} tunnel={tunnel} onClose={() => setOpen(null)} />}
  </Section>;
}
