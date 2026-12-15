import { FormEvent, useState } from "react";
import { useReadOnlySession } from "../lib/api";
import { previewAndApplyConfig, readConfiguration, useConfiguration } from "../lib/configuration";
import { untrustedWireGuardNetwork } from "../lib/trustedNetworks";
import { assertUnchanged } from "../lib/network";

type Props = {
  onError: (message: string) => void;
};

const IPV4_RE = /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/;
const IPV6_RE = /^[0-9a-fA-F:]{2,39}\/\d{1,3}$/;

function isValidCidr(value: string): boolean {
  if (IPV4_RE.test(value)) {
    const [octets, prefix] = [value.split("/")[0].split("."), Number(value.split("/")[1])];
    return prefix <= 32 && octets.every((octet) => Number(octet) <= 255);
  }
  if (IPV6_RE.test(value)) {
    const [address, prefix] = [value.split("/")[0], Number(value.split("/")[1])];
    if (prefix > 128) return false;
    if (address.includes("::")) return /^([0-9a-fA-F]{1,4}:)*::([0-9a-fA-F]{1,4}:)*[0-9a-fA-F]{0,4}$/.test(address) || address === "::";
    return address.split(":").length === 8 && address.split(":").every((group) => /^[0-9a-fA-F]{1,4}$/.test(group));
  }
  return false;
}

export default function TrustedNetworksPanel({ onError }: Props) {
  const config = useConfiguration();
  const networks = config?.trusted_networks || [];
  const loaded = config !== null;
  const untrustedTunnel = config ? untrustedWireGuardNetwork(config) : null;
  const [saving, setSaving] = useState(false);
  const readOnly = useReadOnlySession();
  const [input, setInput] = useState("");

  const persist = async (action: "add" | "remove", network: string) => {
    if (readOnly || saving) return false;
    setSaving(true);
    try {
      const config = await readConfiguration({ cache: "reload" });
      const current = config.trusted_networks ?? [];
      if (action === "add") {
        if (current.includes(network)) throw new Error(`${network} is already on the trusted list.`);
        config.trusted_networks = [...current, network];
      } else {
        // A concurrent removal could make this the last path to the dashboard.
        assertUnchanged(networks, current);
        config.trusted_networks = current.filter(item => item !== network);
      }
      const result = await previewAndApplyConfig(config);
      if (result.cancelled) return false;
      onError("");
      return true;
    } catch (error) {
      onError(error instanceof Error ? error.message : "Trusted networks update failed");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const value = input.trim();
    if (!isValidCidr(value)) {
      onError(`"${value}" is not a valid CIDR network (e.g. 192.168.1.0/24).`);
      return;
    }
    if (await persist("add", value)) setInput("");
  };

  const remove = async (network: string) => {
    await persist("remove", network);
  };

  return (
    <div className="classic-live-card classic-security-card classic-trusted-networks">
      <h3>Trusted networks</h3>
      <p className="classic-security-intro">
        Only devices connecting from these networks can access the MinimalRouter administration interface.
        This does not replace the router password — both layers apply.
      </p>

      {untrustedTunnel && (
        <div className="trusted-networks-notice" role="status">
          <p>
            WireGuard is on, but its network <code>{untrustedTunnel}</code> is not trusted. Remote devices can open the
            dashboard page through the tunnel, yet cannot sign in or manage the router until you trust it.
          </p>
          <button className="button secondary" disabled={saving || readOnly} onClick={() => persist("add", untrustedTunnel)} type="button">
            Trust WireGuard network
          </button>
        </div>
      )}

      {!loaded ? (
        <p className="classic-security-empty">Loading…</p>
      ) : (
        <form className="form-grid" data-unsaved={!!input.trim()} onSubmit={add}>
          <label className="field">
            <span>Network (CIDR)</span>
            <input
              disabled={saving || readOnly}
              onChange={(event) => setInput(event.target.value)}
              placeholder="192.168.1.0/24"
              value={input}
            />
          </label>
          <div className="modal-actions">
            <button className="button secondary" disabled={saving || readOnly} type="submit">Add network</button>
          </div>
        </form>
      )}

      <table className="classic-security-table">
        <thead><tr><th>Trusted network</th><th>Action</th></tr></thead>
        <tbody>
          {!loaded && <tr><td colSpan={2} className="empty-state">Loading…</td></tr>}
          {loaded && networks.length === 0 && <tr><td colSpan={2} className="empty-state">No trusted networks configured — administration is only reachable from localhost.</td></tr>}
          {loaded && networks.map((network) => (
            <tr key={network}>
              <td><code>{network}</code></td>
              <td><button className="icon-danger" disabled={saving || readOnly} onClick={() => remove(network)} aria-label={`Remove network ${network}`} title="Remove network" type="button">✕</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
