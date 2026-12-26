import { useState } from "react";
import type { RouterConfig } from "../api-types";
import DraftSetting, { DraftWindow, secretProblem } from "../components/DraftSetting";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { deviceIcon, Field, Icon, PageLink, PowerSwitch, Reading, Section, Sign, State } from "../horizon/ui";
import { addressInLAN, assertUnchanged } from "../lib/network";

const read = ({ squid_proxy: proxy }: RouterConfig) => ({ port: String(proxy.port), username: proxy.username, password: "" });
const problemOf = (ip: string, config: RouterConfig) => addressInLAN(ip, config)
  || (config.squid_proxy.restricted_ips?.some(client => client.ip_address === ip) ? "This device is already in the list." : "");

function Restrictions() {
  const { config, leases, locked, applyConfig } = useRouter();
  const [adding, setAdding] = useState(false);
  const { squid_proxy: proxy } = config, clients = proxy.restricted_ips ?? [];
  const known = new Map<string, string>();
  for (const device of [...leases, ...(config.dhcp.static_leases ?? [])]) if (!addressInLAN(device.ip_address, config)) known.set(device.ip_address, device.hostname || "");
  const free = Array.from(known).filter(([ip]) => !clients.some(client => client.ip_address === ip));

  const update = (index: number, enabled: boolean | null) => void applyConfig(next => {
    // An older configuration can contain duplicate addresses. Never modify a different row after a refresh.
    assertUnchanged(clients, next.squid_proxy.restricted_ips);
    assertUnchanged(proxy.enabled, next.squid_proxy.enabled);
    if (enabled === null) next.squid_proxy.restricted_ips.splice(index, 1);
    else next.squid_proxy.restricted_ips[index].enabled = enabled;
  }, `Restriction ${enabled === null ? "removed" : enabled ? "enabled" : "disabled"} for ${clients[index].ip_address}.`);

  return <Section title="Restricted devices" lead={`They reach the web only through the proxy.${proxy.enabled ? "" : " Paused while the proxy is off."}`}
    action={<button type="button" className="button primary" disabled={locked} onClick={event => { event.currentTarget.focus(); setAdding(true); }}><Icon name="plus" />Add a device</button>}>
    {clients.length === 0 ? <p className="hz-empty">No restricted devices yet.</p> : <ul className="hz-rows is-tight hz-clients">{clients.map(({ ip_address: ip, hostname: name, enabled }, index) => <li key={`${ip}-${index}`}>
      <div className="hz-who"><Sign icon={deviceIcon(name)} tone={enabled && proxy.enabled ? "good" : "neutral"} /><div><strong>{name || ip}</strong>{name && <small>{ip}</small>}</div></div>
      <div className="hz-row-actions"><button type="button" className="button quiet small" disabled={locked} aria-label={`Remove restriction for ${ip}`} onClick={() => update(index, null)}>Remove</button>
        <PowerSwitch label={`Restriction for ${ip}`} checked={enabled} disabled={locked} onChange={() => update(index, !enabled)} /></div></li>)}</ul>}

    {adding && <DraftWindow title="Restrict a device" lead={<>Reserve its address under <PageLink to="network">LAN & DHCP</PageLink> first, so it does not change.</>} label="Add restriction" success="Restriction saved."
      read={() => ({ ip: "", name: "" })} validate={(draft, latest) => problemOf(draft.ip.trim(), latest)}
      write={(next, draft) => {
        const ip = draft.ip.trim(), latest = problemOf(ip, next);
        if (latest) throw new Error(latest);
        assertUnchanged(proxy.enabled, next.squid_proxy.enabled);
        (next.squid_proxy.restricted_ips ??= []).push({ ip_address: ip, hostname: draft.name.trim(), enabled: true });
      }} onClose={() => setAdding(false)}>
      {(draft, change) => <div className="hz-fields">
        {free.length > 0 && <Field label="Known device" wide><select value={known.has(draft.ip) ? draft.ip : ""} onChange={event => change({ ip: event.target.value, name: known.get(event.target.value) || "" })}>
          <option value="">Enter an address by hand</option>{free.map(([ip, name]) => <option key={ip} value={ip}>{name ? `${name}, ${ip}` : ip}</option>)}</select></Field>}
        <Field label="Address"><input required inputMode="decimal" autoComplete="off" value={draft.ip} onChange={event => { const ip = event.target.value; change({ ip, name: known.has(draft.ip) || known.has(ip) ? known.get(ip) || "" : draft.name }); }} /></Field>
        <Field label="Device name (optional)"><input maxLength={255} value={draft.name} onChange={event => change({ ...draft, name: event.target.value })} autoComplete="off" /></Field>
      </div>}
    </DraftWindow>}
  </Section>;
}

export default function Squid() {
  const { config, locked, applyConfig } = useRouter();
  const { squid_proxy: proxy } = config, tone = proxy.enabled ? "good" : "off", listed = proxy.restricted_ips?.length ?? 0;
  return <div id="squid">
    <PageScene tone={tone} lead={<p>A web proxy with a password for devices in this network. It keeps no copies of pages.</p>}
      power={{ label: "Enable the proxy", checked: proxy.enabled, disabled: locked,
        onChange: enabled => void applyConfig(next => { next.squid_proxy = { ...next.squid_proxy, enabled }; }, enabled ? "Squid proxy enabled." : "Squid proxy disabled.") }}
      facts={<>
        <Reading label="User name" note="Password protected">{proxy.username}</Reading>
        <Reading label="Restricted devices" note={listed ? `${listed} in the list` : undefined}>{proxy.restricted_ips?.filter(client => client.enabled).length ?? 0}</Reading>
        <Reading label="Reachable from" note="Never from the Internet">Your LAN</Reading>
      </>}>
      <State tone={tone}>{proxy.enabled ? "Proxy Enabled" : "Proxy Off"}</State>
      <p className="hz-hostname">{config.lan.ip_address}:{proxy.port}</p>
      <p>Address and port for the browser</p>
    </PageScene>

    <div className="hz-page">
      <DraftSetting icon="key" title="Port and sign-in" span={12} value={`Port ${proxy.port}, user ${proxy.username}`} note="Enter them with the address of the router in the browser or app that should use the proxy."
        lead="A new password works at once. Devices that use the old one are asked again." label="Save settings" success="Squid proxy configuration applied." read={read}
        validate={draft => secretProblem(draft.password)}
        write={(next, draft) => { next.squid_proxy = { ...next.squid_proxy, port: Number(draft.port), username: draft.username.trim(), password: draft.password || next.squid_proxy.password }; }}>
        {(draft, change) => <div className="hz-fields">
          <Field label="Port"><input type="number" min={1} max={65535} required value={draft.port} onChange={event => change({ ...draft, port: event.target.value })} /></Field>
          <Field label="Username"><input required maxLength={64} pattern="^[A-Za-z0-9][A-Za-z0-9_.\-]*$" title="Letters, numbers, dot, underscore or hyphen; must start with a letter or number" autoComplete="off" value={draft.username} onChange={event => change({ ...draft, username: event.target.value })} /></Field>
          <Field label="New password" wide><input type="password" autoComplete="new-password" minLength={8} maxLength={1024} title="At least 8 characters" placeholder="Leave blank to keep stored secret" value={draft.password} onChange={event => change({ ...draft, password: event.target.value })} /></Field>
        </div>}
      </DraftSetting>
      <Restrictions />
    </div>
  </div>;
}
