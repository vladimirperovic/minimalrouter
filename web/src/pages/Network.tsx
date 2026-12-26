import { useCallback, useState } from "react";
import type { RouterConfig } from "../api-types";
import AddressMap from "../components/AddressMap";
import { isValidIPv4 } from "../components/deviceReservation";
import DraftSetting, { secretProblem } from "../components/DraftSetting";
import IsolatedNetworks from "../components/IsolatedNetworks";
import NetworkDevices from "../components/NetworkDevices";
import { count } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { Field, Icon, Notice, Reading, Section, State, type Tone } from "../horizon/ui";
import { apiFetch } from "../lib/api";
import { addressInLAN, managementURL, type LANStatus } from "../lib/network";
import { isDomain, isHostLabel, networkOf, poolProblem, recordsProblem } from "../lib/segments";
import { useInterfaces } from "../lib/useInterfaces";
import { useVisiblePolling } from "../lib/useVisiblePolling";

const readLAN = (config: RouterConfig) => config.lan;
const readPool = ({ dhcp }: RouterConfig) => ({ range_start: dhcp.range_start, range_end: dhcp.range_end, lease_time: dhcp.lease_time });
const readResolvers = (config: RouterConfig) => [0, 1, 2].map(i => config.dhcp.dns_servers?.[i] ?? "");
const readRecords = (config: RouterConfig) => config.dns?.records ?? [];
const readName = ({ system }: RouterConfig) => ({ hostname: system.hostname, domain: system.domain });
const readWAN = ({ wan }: RouterConfig) => ({ username: wan.username, interface: wan.interface, mtu: wan.mtu, password: "" });
const lasting = (time: string) => { const amount = Number(time.replace(/\D/g, "")); return count(amount, time.endsWith("m") ? "minute" : "hour"); };

const providers: Array<[name: string, addresses: string[]]> = [["Cloudflare", ["1.1.1.1", "1.0.0.1", ""]], ["Quad9", ["9.9.9.9", "149.112.112.112", ""]], ["Google", ["8.8.8.8", "8.8.4.4", ""]]];

function resolversProblem(draft: string[], config: RouterConfig) {
  const used = draft.map(item => item.trim()).filter(Boolean);
  if (used.length === 0) return "At least one resolver is needed, or no name can be found on the Internet.";
  if (used.some(item => !isValidIPv4(item))) return "Enter IPv4 addresses, for example 1.1.1.1.";
  if (used.some(item => item === config.lan.ip_address || item.startsWith("127."))) return "The router cannot ask itself. Enter addresses of outside resolvers.";
  return new Set(used).size === used.length ? "" : "The same resolver is entered twice.";
}

export default function Network() {
  const { config, runtime, health, locked, applyConfig } = useRouter();
  const { lan, dhcp, wan, system } = config;
  const ports = useInterfaces();
  const [status, setStatus] = useState<LANStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/network/lan", { signal });
      const body = response.ok ? await response.json() as LANStatus : null;
      if (!body?.pool) throw new Error("LAN status unavailable");
      if (!signal.aborted) { setStatus(body); setFailed(false); }
    } catch { if (!signal.aborted) setFailed(true); }
  }, []);
  useVisiblePolling(load, 30_000, true, String(config.revision));

  const port = ports.find(item => item.name === lan.interface);
  const [tone, link]: [Tone, string] = !port ? ["neutral", "State unknown"] : !port.up ? ["bad", "Turned off"] : !port.carrier_known ? ["neutral", "Cable unknown"] : port.carrier ? ["good", "Connected"] : ["warning", "No cable"];
  const dns = health?.checks.find(item => item.id === "dns_dhcp"), weak = dns?.state === "warning" || dns?.state === "degraded";
  const pool = failed ? undefined : status?.pool, records = config.dns?.records ?? [];
  const network = networkOf(lan.cidr) ?? lan.cidr;
  // Without the line neither of these can work, so it stays on until they are off.
  const needing = [config.wireguard.enabled && "WireGuard", config.cloudflare.ddns_enabled && "Dynamic DNS"].filter(Boolean).join(" and ");
  const online = runtime.available === true && runtime.wan_connected === true;

  return <div id="network">
    <PageScene tone={tone} lead={<p>Your devices, their addresses and names, and the line to the Internet.</p>} facts={<>
      <Reading label="Given out now" note={pool ? `of ${pool.capacity} automatic addresses` : undefined}>{pool ? pool.observed_leases : "Unknown"}</Reading>
      <Reading label="Left in the pool" note={dhcp.enabled ? "For new devices" : "The router gives out no addresses"}>{pool?.free ?? "Unknown"}</Reading>
      <Reading label="Reserved" note="Always the same address">{dhcp.static_leases?.length ?? 0}</Reading>
      <Reading label="Names" tone={dns?.state === "recovery_required" ? "bad" : weak ? "warning" : undefined} note={dns?.summary}>
        {dns?.state === "healthy" ? "Answering" : dns?.state === "recovery_required" ? "Recovery required" : weak ? "Needs attention" : "Unknown"}</Reading>
      <Reading label="Internet line" note={wan.enabled ? wan.interface : "Turned off"}>{!wan.enabled ? "Off" : runtime.available !== true ? "Unknown" : online ? "Connected" : "Not connected"}</Reading>
    </>}>
      <State tone={tone}>{lan.interface}, {link.toLowerCase()}</State>
      <p className="hz-hostname">{lan.ip_address}</p>
      <p>Router address in {network}</p>
    </PageScene>

    <div className="hz-page">
      {failed && <Notice tone="warning">The state of the local network could not be read. Numbers may be missing.</Notice>}
      {status?.warnings?.map(warning => <Notice tone="warning" key={warning}>{warning}</Notice>)}
      <NetworkDevices />

      <Section id="address-space" title="Address space"><AddressMap /></Section>

      <DraftSetting id="dhcp-pool" icon="addresses" tone={dhcp.enabled ? "good" : "neutral"} title="Automatic addresses" value={<>{dhcp.range_start} <small>to</small> {dhcp.range_end.replace(/^.*\./, ".")}</>} note={dhcp.enabled ? `A device keeps its address for ${lasting(dhcp.lease_time)}` : "Off, the router gives out no addresses"}
        power={{ label: "Give out addresses", checked: dhcp.enabled, disabled: locked, onChange: enabled => void applyConfig(next => { next.dhcp = { ...next.dhcp, enabled }; }, enabled ? "Devices get their addresses from the router." : "The router no longer gives out addresses.") }}
        lead="DHCP gives every new device a free address from this range. Names keep working when it is off." label="Save pool" success="DHCP settings saved."
        read={readPool} write={(next, draft) => { next.dhcp = { ...next.dhcp, ...draft }; }} validate={poolProblem}>
        {(draft, change) => {
          const unit = draft.lease_time.endsWith("m") ? "m" : "h", amount = draft.lease_time.replace(/\D/g, "");
          return <div className="hz-fields">
            <Field label="First address"><input name="dhcp_start" value={draft.range_start} required inputMode="decimal" autoComplete="off" onChange={event => change({ ...draft, range_start: event.target.value.trim() })} /></Field>
            <Field label="Last address"><input name="dhcp_end" value={draft.range_end} required inputMode="decimal" autoComplete="off" onChange={event => change({ ...draft, range_end: event.target.value.trim() })} /></Field>
            <div className="field"><span id="lease-label">A device keeps its address for</span><div className="hz-amount" role="group" aria-labelledby="lease-label">
              <input name="lease_time" type="number" min={1} max={unit === "h" ? 168 : 10080} required value={amount} aria-label="Lease time" onChange={event => change({ ...draft, lease_time: `${event.target.value}${unit}` })} />
              <select aria-label="Unit" value={unit} onChange={event => change({ ...draft, lease_time: `${amount}${event.target.value}` })}><option value="h">hours</option><option value="m">minutes</option></select></div></div>
          </div>;
        }}
      </DraftSetting>

      <DraftSetting id="internet-line" icon="internet" tone={online ? "good" : wan.enabled ? "warning" : "neutral"} title="Internet line" value={!wan.enabled ? "Off" : `PPPoE on ${wan.interface}`} note={wan.username ? `User ${wan.username}` : "No user name saved"}
        power={{ label: "Connect to the Internet", checked: wan.enabled, disabled: locked, onChange: enabled => void applyConfig(next => {
          if (!enabled && needing) throw new Error(`Turn off ${needing} first. Without this line it cannot work.`);
          next.wan = { ...next.wan, enabled };
        }, enabled ? "The Internet line is on." : "The Internet line is off.") }}
        lead="The PPPoE login that your provider gave you. Saving restarts the line, so the Internet stops for a moment." label="Save line" success="WAN settings saved."
        read={readWAN} write={(next, draft) => { next.wan = { ...next.wan, ...draft, password: draft.password || next.wan.password }; }} validate={draft => secretProblem(draft.password)}>
        {(draft, change) => <>
          <div className="hz-fields">
            <Field label="User name"><input name="pppoe_username" value={draft.username} autoComplete="off" autoCapitalize="none" onChange={event => change({ ...draft, username: event.target.value })} /></Field>
            <Field label="New password"><input name="pppoe_password" type="password" autoComplete="new-password" placeholder="Leave empty to keep the saved one" value={draft.password} onChange={event => change({ ...draft, password: event.target.value })} /></Field>
            <Field label="Port to the modem"><input name="wan_interface" list="wan-ports" value={draft.interface} required autoComplete="off" onChange={event => change({ ...draft, interface: event.target.value })} /></Field>
            <Field label="Packet size, MTU" hint="1492 suits almost every PPPoE line."><input name="wan_mtu" type="number" min={1280} max={1500} required value={draft.mtu || ""} onChange={event => change({ ...draft, mtu: Number(event.target.value) })} /></Field>
          </div>
          <datalist id="wan-ports">{ports.filter(item => item.name !== lan.interface).map(item => <option key={item.name} value={item.name}>{item.carrier ? "Cable connected" : "No cable"}</option>)}</datalist>
        </>}
      </DraftSetting>

      <DraftSetting id="resolvers" icon="book" title="DNS servers" value={dhcp.dns_servers?.[0] ?? "Not set"} note={(dhcp.dns_servers?.length ?? 0) > 1 ? `Then ${dhcp.dns_servers.slice(1).join(" and ")}` : "No second one"}
        lead="The router asks them for every name it does not know itself. The questions travel as plain DNS." label="Save resolvers" success="DNS resolvers saved." read={readResolvers} validate={resolversProblem}
        write={(next, draft) => { next.dhcp.dns_enabled = false; next.dhcp.dns_servers = draft.map(item => item.trim()).filter(Boolean); }}>
        {(draft, change, disabled) => <>
          <div className="hz-toolbar"><span>Fill in</span>{providers.map(([name, addresses]) => <button key={name} type="button" className="button quiet small" disabled={disabled} onClick={() => change(addresses)}>{name}</button>)}</div>
          <div className="hz-fields is-three">{["First", "Second, optional", "Third, optional"].map((label, i) => <Field key={label} label={label}>
            <input name={`dns_server_${i}`} value={draft[i]} required={i === 0} inputMode="decimal" autoComplete="off" onChange={event => change(draft.map((item, at) => at === i ? event.target.value : item))} /></Field>)}</div>
        </>}
      </DraftSetting>

      <DraftSetting id="local-names" icon="tag" title="Local names" value={records.length ? count(records.length, "name") : "None"} note={records.length ? records.slice(0, 2).map(record => record.name).join(", ") + (records.length > 2 ? " and more" : "") : "Reservations with a name already have one"}
        lead="Reach a device or a service by name instead of its address." label="Save names" success="Local names saved."
        read={readRecords} write={(next, draft) => { next.dns = { ...next.dns, records: draft }; }} validate={recordsProblem}>
        {(draft, change, disabled) => <>
          {draft.length > 0 && <ul className="hz-pairs">{draft.map((record, i) => {
            const set = (next: Partial<typeof record>) => change(draft.map((item, at) => at === i ? { ...item, ...next } : item));
            return <li key={i}>
              <input name={`dns_record_name_${i}`} aria-label={`Name ${i + 1}`} value={record.name} required autoComplete="off" autoCapitalize="none" placeholder="nas.home.arpa" onChange={event => set({ name: event.target.value.trim() })} />
              <input name={`dns_record_ip_${i}`} aria-label={`Address ${i + 1}`} value={record.ip} required autoComplete="off" inputMode="decimal" placeholder="192.168.1.30" onChange={event => set({ ip: event.target.value.trim() })} />
              <button type="button" className="hz-round" disabled={disabled} aria-label={`Remove ${record.name || "this name"}`} onClick={() => change(draft.filter((_, at) => at !== i))}><Icon name="close" /></button></li>;
          })}</ul>}
          <div><button type="button" className="button secondary small" disabled={disabled} onClick={() => change([...draft, { name: "", ip: "" }])}><Icon name="plus" />Add a name</button></div>
        </>}
      </DraftSetting>

      <DraftSetting id="lan-address" icon="router" title="Router address" value={lan.ip_address} note={`Port ${lan.interface}, network ${network}`}
        lead="Where your devices find the router and this dashboard." label="Save address" success="Local network settings saved."
        read={readLAN} write={(next, draft) => { next.lan = { ...draft, cidr: `${draft.ip_address}/${next.lan.cidr.split("/")[1]}` }; }} validate={draft => addressInLAN(draft.ip_address, config, true)}>
        {(draft, change) => <>
          <Field label="Address" hint="The port and the size of the network change only at the console of the router, so a mistake cannot lock you out."><input name="lan_ip" value={draft.ip_address} required inputMode="decimal" autoComplete="off" onChange={event => change({ ...draft, ip_address: event.target.value.trim() })} /></Field>
          {draft.ip_address !== lan.ip_address && !addressInLAN(draft.ip_address, config, true) && <Notice tone="warning">After saving, open <strong>{managementURL({ ...config, lan: draft })}</strong> and confirm. Without that the old address comes back by itself.</Notice>}
        </>}
      </DraftSetting>

      <DraftSetting id="router-name" icon="network" title="Router name" value={system.hostname} note={`Names on this network end in .${system.domain}`} lead="How the router and your devices are called on this network." label="Save name" success="Router name saved."
        read={readName} write={(next, draft) => { next.system = { ...next.system, ...draft }; }}
        validate={draft => !isHostLabel(draft.hostname) ? "The name may contain letters, numbers and hyphens, up to 63 characters." : !isDomain(draft.domain) ? "Enter an ending such as lan or home.arpa." : ""}>
        {(draft, change) => <>
          <div className="hz-fields">
            <Field label="Name"><input name="system_hostname" value={draft.hostname} required maxLength={63} autoComplete="off" autoCapitalize="none" onChange={event => change({ ...draft, hostname: event.target.value.trim() })} /></Field>
            <Field label="Ending"><input name="system_domain" value={draft.domain} required maxLength={253} autoComplete="off" autoCapitalize="none" onChange={event => change({ ...draft, domain: event.target.value.trim() })} /></Field>
          </div>
          {(draft.hostname !== system.hostname || draft.domain !== system.domain) && <p className="hz-hint">The dashboard then makes a new certificate, so the browser asks once more whether you trust it.</p>}
        </>}
      </DraftSetting>

      <IsolatedNetworks ports={ports} />
    </div>
  </div>;
}
