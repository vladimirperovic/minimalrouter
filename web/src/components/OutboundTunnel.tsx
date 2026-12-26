import { useState } from "react";
import type { RouterConfig } from "../api-types";
import { ago, bytes } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { CopyText, Field, Setting, type Tone } from "../horizon/ui";
import { apiFetch, responseError } from "../lib/api";
import DraftSetting, { secretProblem } from "./DraftSetting";

const read = ({ wg_client: client }: RouterConfig) => ({
  endpoint: client.endpoint, publicKey: client.public_key, address: client.address, networks: (client.allowed_ips || []).join(", "),
  keepalive: String(client.persistent_keepalive ?? 25), privateKey: "", presharedKey: "", withoutPreshared: false,
});
type Draft = ReturnType<typeof read>;

/** The tunnel this router opens itself, for example to an office. The other side can only answer. */
export default function OutboundTunnel() {
  const { config, runtime, locked, applyConfig } = useRouter();
  const { wg_client: client } = config, live = runtime.wireguard_client;
  if (!client) return <Setting icon="route" title="Outbound tunnel" value="Unavailable" span={6}>This router does not report the settings of an outbound tunnel.</Setting>;
  const ready = Boolean(client.endpoint);
  const [state, tone]: [string, Tone] = !client.enabled ? ["Off", "neutral"] : !live ? ["Unknown", "neutral"] : live.online ? ["Connected", "good"] : ["Waiting for an answer", "warning"];
  return <DraftSetting icon="route" title="Outbound tunnel" id="outbound-tunnel" tone={tone} value={state} span={6} wide action={ready ? "Change" : "Set up"}
    note={ready ? <>To {client.endpoint}{live && client.enabled && <>, last heard {ago(live.last_handshake_epoch).toLowerCase()}. {bytes(live.rx_bytes ?? 0)} in, {bytes(live.tx_bytes ?? 0)} out</>}</> : "Connects this router to an office or another site."}
    lead="The remote site sees only the tunnel address and can answer, but it can never start a connection into your network."
    power={ready ? { label: "Enable outbound tunnel", checked: client.enabled, disabled: locked, onChange: enabled => void applyConfig(next => { next.wg_client = { ...next.wg_client, enabled }; }, enabled ? "Outbound tunnel enabled." : "Outbound tunnel disabled.") } : undefined}
    label="Save client tunnel" success="Outbound tunnel saved." read={read}
    validate={draft => secretProblem(draft.privateKey) || secretProblem(draft.presharedKey)}
    write={(next, draft) => {
      next.wg_client = { ...next.wg_client, endpoint: draft.endpoint.trim(), public_key: draft.publicKey.trim(), address: draft.address.trim(),
        allowed_ips: draft.networks.split(",").map(item => item.trim()).filter(Boolean), persistent_keepalive: Number(draft.keepalive),
        private_key: draft.privateKey.trim() || next.wg_client.private_key, preshared_key: draft.withoutPreshared ? "" : draft.presharedKey.trim() || next.wg_client.preshared_key };
    }}>
    {(draft, change, disabled) => <Fields draft={draft} change={change} disabled={disabled} preshared={Boolean(client.preshared_key)} />}
  </DraftSetting>;
}

function Fields({ draft, change, disabled, preshared }: { draft: Draft; change: (draft: Draft) => void; disabled: boolean; preshared: boolean }) {
  const { setError } = useRouter();
  const [publicKey, setPublicKey] = useState("");
  const [generating, setGenerating] = useState(false);
  const set = (next: Partial<Draft>) => change({ ...draft, ...next });
  const generate = async () => {
    setGenerating(true);
    try {
      const response = await apiFetch("/api/v1/wireguard/client/keys", { method: "POST" });
      if (!response.ok) throw new Error(await responseError(response, `Key generation failed (${response.status})`));
      const keys = await response.json().catch(() => null) as { private_key?: unknown; public_key?: unknown } | null;
      if (typeof keys?.private_key !== "string" || !keys.private_key || typeof keys.public_key !== "string" || !keys.public_key) throw new Error("The router did not return a key pair. Try again.");
      set({ privateKey: keys.private_key });
      setPublicKey(keys.public_key);
    } catch (e) { setError(e instanceof Error ? e.message : "Key generation failed"); }
    finally { setGenerating(false); }
  };
  return <>
    <div className="hz-fields">
      <Field label="Remote endpoint"><input value={draft.endpoint} onChange={event => set({ endpoint: event.target.value })} placeholder="office.example.com:51820" autoComplete="off" required /></Field>
      <Field label="Remote public key"><input value={draft.publicKey} onChange={event => set({ publicKey: event.target.value })} autoComplete="off" required /></Field>
      <Field label="Local tunnel address"><input value={draft.address} onChange={event => set({ address: event.target.value })} placeholder="10.7.0.2/32" autoComplete="off" required /></Field>
      <Field label="Remote networks, comma separated"><input value={draft.networks} onChange={event => set({ networks: event.target.value })} placeholder="10.7.0.0/24" autoComplete="off" required /></Field>
      <Field label="Local private key"><input type="password" autoComplete="new-password" value={draft.privateKey} onChange={event => { setPublicKey(""); set({ privateKey: event.target.value }); }} placeholder="Leave blank to keep saved key" /></Field>
      <Field label="Preshared key (optional)"><input type="password" autoComplete="new-password" disabled={draft.withoutPreshared} value={draft.presharedKey} onChange={event => set({ presharedKey: event.target.value })} placeholder={preshared ? "Leave blank to keep saved key" : "Only if the other side uses one"} /></Field>
      <Field label="Persistent keepalive (s)" hint="25 keeps the tunnel open behind most routers. 0 turns it off."><input type="number" min="0" max="65535" required value={draft.keepalive} onChange={event => set({ keepalive: event.target.value })} /></Field>
    </div>
    {preshared && <label className="hz-check"><input type="checkbox" checked={draft.withoutPreshared} onChange={event => set({ withoutPreshared: event.target.checked })} /><span>Remove stored preshared key</span></label>}
    <div className="hz-actions"><button className="button secondary" disabled={disabled || generating} onClick={() => void generate()} type="button">{generating ? "Generating" : "Generate key pair"}</button></div>
    {publicKey && <CopyText label="Add this public key on the remote side" value={publicKey} />}
  </>;
}
