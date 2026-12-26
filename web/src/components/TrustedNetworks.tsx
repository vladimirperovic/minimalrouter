import { useState, type FormEvent } from "react";
import { useRouter } from "../horizon/router";
import { Field, Notice, Section } from "../horizon/ui";
import { assertUnchanged } from "../lib/network";
import { ipv4NetworkOf, trustedNetworkProblem, trustedNetworksCover, untrustedWireGuardNetwork } from "../lib/trustedNetworks";

/** The networks from which the sign-in page can be opened at all. */
export default function TrustedNetworks() {
  const { config, locked, changePending, applyConfig } = useRouter();
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const networks = config.trusted_networks ?? [], untrusted = untrustedWireGuardNetwork(config), busy = locked || changePending;

  // What a network is, as far as the settings tell.
  const known: Array<[name: string, cidr: string]> = [["Local network", config.lan.cidr], ["Remote devices over WireGuard", config.wireguard.address],
    ...(config.firewall.extra_lans ?? []).map((item): [string, string] => [`Isolated network ${item.name}`, item.cidr])];
  const nameOf = (network: string) => known.filter(([, cidr]) => trustedNetworksCover([network], ipv4NetworkOf(cidr) ?? "")).map(([name]) => name).join(", ") || "Added by hand";

  const add = (network: string) => applyConfig(next => {
    const problem = trustedNetworkProblem(network, next.trusted_networks ?? []);
    if (problem) throw new Error(problem);
    next.trusted_networks = [...next.trusted_networks ?? [], network];
  }, `${network} is trusted.`);
  const remove = (network: string) => void applyConfig(next => {
    // Another removal in the meantime could make this the last way in.
    assertUnchanged(networks, next.trusted_networks ?? []);
    next.trusted_networks = networks.filter(item => item !== network);
  }, `${network} is no longer trusted.`);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const network = typed.trim(), problem = trustedNetworkProblem(network, networks);
    setError(problem);
    if (!busy && !problem && await add(network)) setTyped("");
  }

  return <Section icon="network" span={6} id="sec-trusted" title="Trusted networks" lead={<><p>Only devices on these networks can reach the sign-in page. They still need a password.</p></>}>
    {untrusted && <Notice tone="warning" title="Remote devices cannot sign in" action={<button type="button" className="button secondary small" disabled={busy} onClick={() => void add(untrusted)}>Trust WireGuard network</button>}>
      WireGuard is on, but its network {untrusted} is not trusted.</Notice>}
    {networks.length === 0 ? <p className="hz-empty">No network is trusted. The dashboard can be opened only on the router itself.</p>
      : <ul className="hz-rows is-tight" aria-label="Trusted networks">{networks.map(network => <li key={network}><div><strong><code>{network}</code></strong><small>{nameOf(network)}</small></div>
        <button type="button" className="button quiet small" aria-label={`Remove network ${network}`} disabled={busy || networks.length === 1} title={networks.length === 1 ? "The last network cannot be removed" : undefined} onClick={() => remove(network)}>Remove</button></li>)}</ul>}
    <form className="hz-form" data-unsaved={Boolean(typed.trim())} onSubmit={event => void submit(event)}>
      <div className="hz-adder"><Field label="Network"><input value={typed} disabled={busy} aria-invalid={Boolean(error)} placeholder="192.168.10.0/24" autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={event => { setTyped(event.target.value); setError(""); }} /></Field>
        <button type="submit" className="button secondary" disabled={busy || !typed.trim()}>Add network</button></div>
      {error && <p className="hz-error" role="alert">{error}</p>}
      <p className="hz-hint">The router refuses a change that would shut out the device you are using.</p>
    </form>
  </Section>;
}
