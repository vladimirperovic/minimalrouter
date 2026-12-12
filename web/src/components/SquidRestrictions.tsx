import { useState, type FormEvent } from "react";
import type { RouterConfig } from "../api-types";
import type { ApplyConfig } from "../lib/configuration";
import { addressInLAN, assertUnchanged, type Lease } from "../lib/network";
import "./SquidRestrictions.css";

type Props = { config: RouterConfig; leases: Lease[]; busy: boolean; applyConfig: ApplyConfig };

function addressError(ip: string, config: RouterConfig) {
  return addressInLAN(ip, config) || (config.squid_proxy.restricted_ips?.some(client => client.ip_address === ip)
    ? "This address is already listed. Enable or remove its existing restriction." : "");
}

export default function SquidRestrictions({ config, leases, busy, applyConfig }: Props) {
  const [address, setAddress] = useState("");
  const [hostname, setHostname] = useState("");
  const [error, setError] = useState("");
  const clients = config.squid_proxy.restricted_ips ?? [];
  const known = new Map<string, string>();
  for (const device of [...leases, ...(config.dhcp.static_leases ?? [])]) {
    if (!addressInLAN(device.ip_address, config)) known.set(device.ip_address, device.hostname || "");
  }

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ip = address.trim();
    const problem = addressError(ip, config);
    setError(problem);
    if (problem || busy) return;
    const saved = await applyConfig(next => {
      const latestError = addressError(ip, next);
      if (latestError) throw new Error(latestError);
      assertUnchanged(config.squid_proxy.enabled, next.squid_proxy.enabled);
      (next.squid_proxy.restricted_ips ??= []).push({ ip_address: ip, hostname: hostname.trim(), enabled: true });
    }, `Restriction saved for ${ip}.`);
    if (saved) { setAddress(""); setHostname(""); }
  }

  function update(index: number, enabled: boolean | null) {
    setError("");
    const client = clients[index];
    void applyConfig(next => {
      // An older configuration can contain duplicate addresses. Never modify a different row after a refresh.
      assertUnchanged(clients, next.squid_proxy.restricted_ips);
      assertUnchanged(config.squid_proxy.enabled, next.squid_proxy.enabled);
      if (enabled === null) next.squid_proxy.restricted_ips.splice(index, 1);
      else next.squid_proxy.restricted_ips[index].enabled = enabled;
    }, `Restriction ${enabled === null ? "removed" : enabled ? "enabled" : "disabled"} for ${client.ip_address}.`);
  }

  return (
    <section className="service-config-card squid-restrictions" aria-labelledby="squid-clients-heading">
      <header className="service-config-header">
        <div className="service-config-title"><div>
          <h3 id="squid-clients-heading">Restricted clients</h3>
          <span>When Squid is enabled, these restrictions block direct routed traffic. Reserve each IP in DHCP and configure the browser to use {config.squid_proxy.port ? `${config.lan.ip_address}:${config.squid_proxy.port}` : "the router’s LAN address and proxy port"}.</span>
        </div></div>
      </header>
      <form className="settings-form" onSubmit={add}>
        {!config.squid_proxy.enabled && <p className="form-note">Restrictions are paused while the proxy is off.</p>}
        <div className="form-grid two">
          {known.size > 0 && <label className="field form-span"><span>Known device</span>
            <select disabled={busy} value={known.has(address) ? address : ""} onChange={e => {
              setAddress(e.target.value); setHostname(known.get(e.target.value) || ""); setError("");
            }}>
              <option value="">Enter an address manually</option>
              {Array.from(known, ([ip, name]) => <option key={ip} value={ip}>{name ? `${name} · ${ip}` : ip}</option>)}
            </select>
          </label>}
          <label className="field"><span>Client IPv4 address</span>
            <input required disabled={busy} inputMode="decimal" autoComplete="off" value={address}
              aria-invalid={Boolean(error)} aria-describedby={error ? "squid-address-error" : undefined}
              onChange={e => {
                const ip = e.target.value;
                if (known.has(address) || known.has(ip)) setHostname(known.get(ip) || "");
                setAddress(ip); setError("");
              }} />
          </label>
          <label className="field"><span>Device name (optional)</span>
            <input disabled={busy} maxLength={255} value={hostname} onChange={e => setHostname(e.target.value)} />
          </label>
        </div>
        {error && <p id="squid-address-error" role="alert">{error}</p>}
        <div className="form-actions"><button type="submit" className="button primary" disabled={busy}>Add restriction</button></div>
      </form>
      {clients.length > 0 && <ul>
        {clients.map(({ ip_address: ip, hostname: name, enabled }, index) => (
          <li key={ip + "-" + index}>
            <div><strong>{ip}</strong>{name && ` · ${name}`}<small>{enabled ? "Enabled" : "Disabled"}</small></div>
            <button type="button" className="button secondary small" disabled={busy}
              aria-label={`${enabled ? "Disable" : "Enable"} restriction for ${ip}`} onClick={() => update(index, !enabled)}>{enabled ? "Disable" : "Enable"}</button>
            <button type="button" className="button secondary small" disabled={busy}
              aria-label={`Remove restriction for ${ip}`} onClick={() => update(index, null)}>Remove</button>
          </li>
        ))}
      </ul>}
    </section>
  );
}
