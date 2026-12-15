import { type FormEvent, useState } from "react";
import { previewAndApplyConfig, readConfiguration, useConfiguration } from "../lib/configuration";
import type { PortForwardRule } from "../api-types";
import { useReadOnlySession } from "../lib/api";
import { assertUnchanged } from "../lib/network";

interface Props {
  blocked?: boolean;
}

const isValidPort = (value: string): boolean => {
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535;
};

const isValidIPv4 = (value: string): boolean => {
  const parts = value.split(".");
  if (parts.length !== 4) return false;
  return parts.every((part) => {
    const octet = Number(part);
    return /^\d{1,3}$/.test(part) && octet >= 0 && octet <= 255;
  });
};

export default function PortForwardsPanel({ blocked: unavailable = false }: Props) {
  const [error, onError] = useState("");
  const blocked = useReadOnlySession() || unavailable;
  const config = useConfiguration();
  const rules = config?.firewall.port_forwards || [];
  const loaded = config !== null;
  const tunnelEnabled = Boolean(config?.wireguard.enabled);
  const tunnelAddress = config?.wireguard.address.split("/")[0] || "";
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [protocol, setProtocol] = useState("tcp");
  const [externalPort, setExternalPort] = useState("");
  const [internalIP, setInternalIP] = useState("");
  const [internalPort, setInternalPort] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [original, setOriginal] = useState<PortForwardRule | null>(null);

  const persist = async (mutate: (current: PortForwardRule[]) => PortForwardRule[]) => {
    if (saving || blocked) return false;
    setSaving(true);
    try {
      const config = await readConfiguration({ cache: "reload" });
      config.firewall.port_forwards = mutate(config.firewall.port_forwards || []);
      const result = await previewAndApplyConfig(config);
      if (result.cancelled) return false;
      onError("");
      return true;
    } catch (error) {
      onError(error instanceof Error ? error.message : "Port forwards update failed");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (rule: PortForwardRule) => {
    setOriginal(structuredClone(rule));
    onError("");
    setEditingId(rule.id);
    setName(rule.name);
    setProtocol(rule.protocol);
    setExternalPort(String(rule.external_port));
    setInternalIP(rule.internal_ip);
    setInternalPort(String(rule.internal_port));
  };

  const cancelEdit = () => {
    setOriginal(null);
    onError("");
    setEditingId(null);
    setName("");
    setProtocol("tcp");
    setExternalPort("");
    setInternalIP("");
    setInternalPort("");
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (!tunnelEnabled) {
      onError("Enable WireGuard first: port forwards are reachable only over the tunnel.");
      return;
    }
    if (!name.trim() || !/^[\p{L}\p{N}][\p{L}\p{N} ._()/-]{0,63}$/u.test(name.trim())) {
      onError("Name must be 1-64 characters and start with a letter or digit (letters, digits, space, . _ ( ) / -).");
      return;
    }
    if (!isValidPort(externalPort)) {
      onError("External port must be between 1 and 65535.");
      return;
    }
    if (!isValidPort(internalPort)) {
      onError("Internal port must be between 1 and 65535.");
      return;
    }
    if (!isValidIPv4(internalIP)) {
      onError("Internal IP must be a valid IPv4 address (e.g. 192.168.1.50).");
      return;
    }
    if (editingId) {
      const saved = await persist(current => {
        const latest = current.find(rule => rule.id === editingId);
        if (!latest || JSON.stringify(latest) !== JSON.stringify(original)) throw Error("This tunnel rule changed in another session. Cancel and reopen it before saving.");
        return current.map((rule) => (
        rule.id === editingId
          ? { ...rule, name: name.trim(), protocol, external_port: Number(externalPort), internal_ip: internalIP, internal_port: Number(internalPort) }
          : rule
        ));
      });
      if (saved) cancelEdit();
      return;
    }
    const rule: PortForwardRule = {
      id: `pf-${Date.now().toString(36)}`,
      name: name.trim(),
      protocol,
      external_port: Number(externalPort),
      internal_ip: internalIP,
      internal_port: Number(internalPort),
      enabled: true,
    };
    if (!await persist(current => [...current, rule])) return;
    setName("");
    setExternalPort("");
    setInternalIP("");
    setInternalPort("");
  };

  const toggle = async (id: string) => {
    const displayed = rules.find(rule => rule.id === id);
    if (!displayed) return;
    await persist(current => {
      assertUnchanged(displayed, current.find(rule => rule.id === id));
      return current.map(rule => rule.id === id ? { ...rule, enabled: !displayed.enabled } : rule);
    });
  };

  const remove = async (id: string) => {
    const saved = await persist(current => {
      assertUnchanged(rules.find(rule => rule.id === id), current.find(rule => rule.id === id));
      return current.filter(rule => rule.id !== id);
    });
    if (saved && editingId === id) cancelEdit();
  };

  return (
    <section className="classic-live-card classic-security-card classic-port-forwards" aria-labelledby="tunnel-forwards-title">
      <header className="port-forward-heading">
        <div className="port-forward-title">
          <span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h10M10 3l4 4-4 4M20 17H10M14 13l-4 4 4 4" /></svg></span>
          <div><p className="eyebrow">WireGuard-only routing</p><h3 id="tunnel-forwards-title">Tunnel port forwards</h3><p>Send traffic arriving on the router&apos;s tunnel address to a service on the LAN. These rules are never exposed to WAN.</p></div>
        </div>
        <span className="port-forward-count">{rules.filter((rule) => rule.enabled).length} active</span>
      </header>

      {!loaded ? (
        <div className="port-forward-empty">Loading tunnel rules…</div>
      ) : !tunnelEnabled ? (
        <div className="port-forward-empty">
          <div>
            <strong>WireGuard is disabled</strong>
            <p>
              Port forwards are DNAT rules bound to the tunnel interface — they are never reachable from WAN. Enable
              WireGuard in the WireGuard section to use them.
            </p>
          </div>
        </div>
      ) : (
        <>
          <form className="port-forward-composer" onSubmit={add}>
            <div className="port-forward-fields">
              <label className="field port-forward-name"><span>Rule name</span><input disabled={saving || blocked} onChange={(event) => setName(event.target.value)} placeholder="OpenCode" value={name} /></label>
              <label className="field port-forward-protocol"><span>Protocol</span><select disabled={saving || blocked} onChange={(event) => setProtocol(event.target.value)} value={protocol}><option value="tcp">TCP</option><option value="udp">UDP</option><option value="both">TCP + UDP</option></select></label>
              <label className="field"><span>Tunnel port</span><input disabled={saving || blocked} inputMode="numeric" onChange={(event) => setExternalPort(event.target.value)} placeholder="4080" value={externalPort} /></label>
              <span className="port-forward-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M14 7l5 5-5 5" /></svg></span>
              <label className="field port-forward-address"><span>LAN destination</span><input disabled={saving || blocked} onChange={(event) => setInternalIP(event.target.value)} placeholder="192.168.1.50" value={internalIP} /></label>
              <label className="field"><span>Service port</span><input disabled={saving || blocked} inputMode="numeric" onChange={(event) => setInternalPort(event.target.value)} placeholder="4080" value={internalPort} /></label>
            </div>
            {error && <p className="fw-error" role="alert">{error}</p>}
            <div className="port-forward-submit"><p><strong>Route preview</strong><span>{tunnelAddress || "tunnel address"}:{externalPort || "port"} → {internalIP || "LAN device"}:{internalPort || "port"}</span></p>{editingId && <button className="modal-action-button" disabled={saving || blocked} onClick={cancelEdit} type="button">Cancel edit</button>}<button className="modal-action-button" disabled={saving || blocked} type="submit"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>{saving ? "Applying…" : editingId ? "Save changes" : "Add tunnel rule"}</button></div>
          </form>

          {rules.length === 0 ? (
            <div className="port-forward-empty"><span aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="5" width="16" height="14" rx="3" /><path d="M8 12h8" /></svg></span><div><strong>No tunnel rules configured</strong><p>Remote WireGuard devices can reach only the services already allowed by the firewall.</p></div></div>
          ) : (
            <div className="port-forward-rules" aria-label="Configured tunnel port forwards">
              {rules.map((rule) => (
                <article className={rule.enabled ? "is-enabled" : ""} key={rule.id}>
                  <div className="port-forward-rule-name"><i aria-hidden="true" /><span><strong>{rule.name}</strong><small>{rule.enabled ? "Forwarding active" : "Rule paused"}</small></span></div>
                  <code>{rule.protocol.toUpperCase()}</code>
                  <div className="port-forward-route"><span>{tunnelAddress}:{rule.external_port}</span><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M5 12h14M14 7l5 5-5 5" /></svg><strong>{rule.internal_ip}:{rule.internal_port}</strong></div>
                  <div className="port-forward-actions"><button disabled={saving || blocked} onClick={() => (editingId === rule.id ? cancelEdit() : startEdit(rule))} type="button">{editingId === rule.id ? "Cancel" : "Edit"}</button><button disabled={saving || blocked} onClick={() => toggle(rule.id)} type="button">{rule.enabled ? "Pause" : "Enable"}</button><button className="is-remove" disabled={saving || blocked} onClick={() => remove(rule.id)} type="button" aria-label={`Remove ${rule.name}`} title={`Remove ${rule.name}`}><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 7h16M9 7V4h6v3M6.5 7l.7 13h9.6l.7-13M10 11v5M14 11v5" /></svg></button></div>
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}
