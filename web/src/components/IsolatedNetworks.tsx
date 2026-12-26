import { useState, type FormEvent } from "react";
import type { ExtraNetwork, RouterConfig } from "../api-types";
import { useRouter } from "../horizon/router";
import { Dialog } from "../horizon/Dialog";
import { Field, Icon, Row, Section } from "../horizon/ui";
import { assertUnchanged, type NetworkInterface } from "../lib/network";
import { firstHost, freeNetwork, isolatedProblem, networkOf, SAFE_NAME } from "../lib/segments";

const lanOf = (config: RouterConfig) => networkOf(config.lan.cidr) ?? config.lan.cidr;
const tunnelOf = (config: RouterConfig) => networkOf(config.wireguard.address) ?? "";
const protocolOf = (network: ExtraNetwork) => (network.protocol || "tcp").toUpperCase();

/** Ports that nothing else uses yet, plus the one already chosen. */
function freePorts(ports: NetworkInterface[], config: RouterConfig, own = "") {
  const used = new Set([config.wan.interface, config.lan.interface, config.wireguard.interface, config.wg_client?.interface, config.wifi.enabled ? config.wifi.interface : "",
    ...(config.firewall.extra_lans ?? []).map(network => network.interface)]);
  return ports.filter(port => port.name === own || !used.has(port.name) && !/^(wl|ath|ra|ppp|wg|br|lo|ifb)/.test(port.name));
}

function Editor({ network, ports, onClose }: { network: ExtraNetwork | null; ports: NetworkInterface[]; onClose: () => void }) {
  const { config, locked, changePending, saving, applyConfig } = useRouter();
  const free = freePorts(ports, config, network?.interface);
  const lan = lanOf(config), tunnel = config.wireguard.enabled ? tunnelOf(config) : "";
  const suggested = freeNetwork(config);
  const [draft, setDraft] = useState(() => network ?? { id: "", name: "", interface: free.find(port => port.carrier)?.name ?? free[0]?.name ?? "", cidr: suggested,
    router_address: firstHost(suggested), dst_ip: "", dst_port: 443, protocol: "tcp", allow_from: [lan], enabled: true });
  const [port, setPort] = useState(String(network?.dst_port ?? ""));
  const [others, setOthers] = useState(draft.allow_from.filter(item => item !== lan && item !== tunnel).join(", "));
  const [start] = useState([draft, port, others]);
  const [error, setError] = useState("");
  const busy = locked || changePending;
  const change = (next: Partial<ExtraNetwork>) => { setDraft({ ...draft, ...next }); setError(""); };
  const allow = (source: string, on: boolean) => change({ allow_from: on ? [...draft.allow_from, source] : draft.allow_from.filter(item => item !== source) });

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const next: ExtraNetwork = { ...draft, id: draft.id || `segment-${crypto.randomUUID()}`, name: draft.name.trim(), cidr: networkOf(draft.cidr) ?? draft.cidr.trim(), dst_port: Number(port),
      allow_from: [...[lan, tunnel].filter(item => item && draft.allow_from.includes(item)), ...others.split(",").map(item => item.trim()).filter(Boolean).map(item => item.includes("/") ? item : `${item}/32`)] };
    const problem = isolatedProblem(next, config);
    setError(problem);
    if (problem) return;
    const saved = await applyConfig(latest => {
      const list = latest.firewall.extra_lans ??= [];
      if (!network) { list.push(next); return; }
      const index = list.findIndex(item => item.id === network.id);
      assertUnchanged(network, list[index]);
      list[index] = next;
    }, `Isolated network ${next.name} saved.`);
    if (saved) onClose();
  }
  async function remove() {
    if (busy || !network) return;
    if (await applyConfig(latest => {
      assertUnchanged(network, latest.firewall.extra_lans?.find(item => item.id === network.id));
      latest.firewall.extra_lans = latest.firewall.extra_lans?.filter(item => item.id !== network.id);
    }, `Isolated network ${network.name} deleted.`)) onClose();
  }

  const dirty = JSON.stringify([draft, port, others]) !== JSON.stringify(start);
  return <Dialog wide icon="plug" title={network ? network.name : "Add an isolated network"} busy={saving} onClose={onClose}
    lead="A port of its own for cameras or a card terminal. Devices there reach nothing: not your network, not WireGuard, not the Internet. You choose who may reach one service inside.">
      <form data-unsaved={dirty} onSubmit={event => void save(event)}>
        <div className="hz-dialog-body">
          <fieldset className="hz-group-fields" disabled={busy}>
            <div className="hz-fields">
              <Field label="Name"><input value={draft.name} onChange={event => change({ name: event.target.value })} maxLength={64} pattern={SAFE_NAME} title="Letters, numbers, spaces and . _ ( ) / -" placeholder="Cameras" autoComplete="off" required /></Field>
              <Field label="Network port" hint={free.length === 0 ? "No free port was found on this router. An isolated network needs a third port." : undefined}>
                {free.length > 0 ? <select value={draft.interface} onChange={event => change({ interface: event.target.value })}>
                  {!free.some(item => item.name === draft.interface) && <option value={draft.interface}>{draft.interface || "Choose a port"}</option>}
                  {free.map(item => <option key={item.name} value={item.name}>{item.name}{item.carrier ? ", cable connected" : ", nothing connected"}</option>)}</select>
                  : <input value={draft.interface} onChange={event => change({ interface: event.target.value.trim() })} placeholder="eth2" required />}</Field>
              <Field label="Network" hint="A range that is used nowhere else."><input value={draft.cidr} required inputMode="decimal" autoComplete="off" placeholder="192.168.50.0/24"
                onChange={event => change({ cidr: event.target.value, router_address: !draft.router_address || draft.router_address === firstHost(draft.cidr) ? firstHost(event.target.value) : draft.router_address })} /></Field>
              <Field label="Address of the router there"><input value={draft.router_address ?? ""} required autoComplete="off" onChange={event => change({ router_address: event.target.value.trim() })} placeholder="192.168.50.1/24" /></Field>
            </div>
            <h4>The service that may be reached</h4>
            <div className="hz-fields is-three">
              <Field label="Address"><input value={draft.dst_ip} required inputMode="decimal" autoComplete="off" onChange={event => change({ dst_ip: event.target.value.trim() })} placeholder="192.168.50.10" /></Field>
              <Field label="Port"><input type="number" min={1} max={65535} required value={port} onChange={event => { setPort(event.target.value); setError(""); }} placeholder="443" /></Field>
              <Field label="Protocol"><select value={draft.protocol || "tcp"} onChange={event => change({ protocol: event.target.value })}><option value="tcp">TCP</option><option value="udp">UDP</option></select></Field>
            </div>
            <h4>Who may reach it</h4>
            <label className="hz-check"><input type="checkbox" checked={draft.allow_from.includes(lan)} onChange={event => allow(lan, event.target.checked)} /><span>The whole local network<small>{lan}</small></span></label>
            {tunnel && <label className="hz-check"><input type="checkbox" checked={draft.allow_from.includes(tunnel)} onChange={event => allow(tunnel, event.target.checked)} /><span>WireGuard devices<small>{tunnel}</small></span></label>}
            <Field label="Only some addresses" hint="Optional. Single addresses or ranges from your local network or WireGuard, with commas between them."><input value={others} autoComplete="off" onChange={event => { setOthers(event.target.value); setError(""); }} placeholder={config.lan.ip_address.replace(/\d+$/, "20")} /></Field>
          </fieldset>
          <p className="hz-hint">Give the devices on this port fixed addresses. The router hands out no addresses and answers no names there.</p>
          {error && <p className="hz-error" role="alert">{error}</p>}
        </div>
        <footer>{network && <button type="button" className="button quiet is-bad" disabled={busy} onClick={() => void remove()}>Delete network</button>}
          <span className="hz-spacer" /><button type="button" className="button secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="button primary" disabled={busy}>{saving ? "Saving" : network ? "Save network" : "Add network"}</button></footer>
      </form>
  </Dialog>;
}

/** A port for things that should not see the rest of the house. */
export default function IsolatedNetworks({ ports }: { ports: NetworkInterface[] }) {
  const { config, locked, changePending, applyConfig, setError } = useRouter();
  const networks = config.firewall.extra_lans ?? [];
  const [open, setOpen] = useState<string | null>(null);
  const busy = locked || changePending;
  const edited = open ? networks.find(network => network.id === open) ?? null : null;

  function toggle(network: ExtraNetwork) {
    const problem = network.enabled ? "" : isolatedProblem({ ...network, enabled: true }, config);
    if (problem) { setError(`${network.name} cannot be turned on yet. ${problem}`); return; }
    void applyConfig(next => {
      const selected = next.firewall.extra_lans?.find(item => item.id === network.id);
      assertUnchanged(network, selected);
      if (selected) selected.enabled = !network.enabled;
    }, `Isolated network ${network.name} ${network.enabled ? "disabled" : "enabled"}.`);
  }

  const from = (source: string) => source === lanOf(config) ? "your network" : source === tunnelOf(config) ? "WireGuard" : source.replace(/\/32$/, "");
  return <Section id="isolated-networks" title="Isolated networks" lead="A separate port for things that should not see the rest of the house."
    action={<button type="button" className="button secondary" disabled={busy} onClick={event => { event.currentTarget.focus(); setOpen(""); }}><Icon name="plus" />Add a network</button>}>
    {networks.length === 0 ? <p className="hz-empty">None yet. You need a free network port on the router.</p>
      : <ul className="hz-deeds">{networks.map(network => <Row key={network.id} icon="plug" tone={network.enabled ? "good" : "off"} title={network.name} openLabel={`Edit ${network.name}`} disabled={busy} onOpen={() => setOpen(network.id)}
        note={<>{network.interface}, {network.cidr}. {protocolOf(network)} port {network.dst_port} at {network.dst_ip} can be reached from {network.allow_from.map(from).join(" and ")}.</>}
        power={{ label: `Isolated network ${network.name}`, checked: network.enabled, disabled: busy, onChange: () => toggle(network) }} />)}</ul>}
    {open !== null && (open === "" || edited) && <Editor key={open} network={edited} ports={ports} onClose={() => setOpen(null)} />}
  </Section>;
}
