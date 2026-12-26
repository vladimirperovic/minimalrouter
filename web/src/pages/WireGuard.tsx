import { useCallback, useState, type FormEvent } from "react";
import type { WireGuardPeer, WireGuardProvisioningPreview } from "../api-types";
import DraftSetting from "../components/DraftSetting";
import OutboundTunnel from "../components/OutboundTunnel";
import WireGuardPeerDetails, { defaultEndpoint, peerAddress, type PeerLive } from "../components/WireGuardPeerDetails";
import { Dialog } from "../horizon/Dialog";
import { ago, bytes } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { deviceIcon, Field, Fold, Icon, PageLink, PowerSwitch, Reading, Readings, Section, Sign, State } from "../horizon/ui";
import { apiFetch, responseError } from "../lib/api";
import { breakable } from "../lib/breakable";
import { confirmAction } from "../lib/confirmAction";
import { downloadIssued, readIssued, type IssuedConfiguration } from "../lib/issuedConfiguration";
import { assertUnchanged } from "../lib/network";
import { endpointOf, networkOf, SAFE_NAME, tunnelAddressProblem, tunnelProblem } from "../lib/segments";
import { trackFormEdits } from "../lib/unsavedChanges";
import { useVisiblePolling } from "../lib/useVisiblePolling";

/** The router allocates addresses and knows whether its key exists. The page only shows the answer. */
function useProvisioning(revision: number) {
  const [preview, setPreview] = useState<(WireGuardProvisioningPreview & { revision: number }) | null>(null);
  const refresh = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/wireguard/provisioning-preview", { signal });
      const body = await response.json() as WireGuardProvisioningPreview;
      // An address can be unavailable while the key status stays authoritative.
      if (!response.ok && typeof body.server_key_configured !== "boolean") throw new Error("WireGuard preview unavailable");
      if (!signal.aborted) setPreview({ ...body, revision, error: [409, 422].includes(response.status) && typeof body.error === "string" ? body.error : undefined });
    } catch { if (!signal.aborted) setPreview(null); }
  }, [revision]);
  useVisiblePolling(refresh, 15_000);
  return preview?.revision === revision ? preview : null;
}

/** The one time the router shows a private key: as a picture for a phone and as a file for everything else. */
function Handover({ issued, onDone }: { issued: IssuedConfiguration; onDone: () => void }) {
  return <div className="hz-issued-body">
    {issued.qr && <img src={issued.qr} alt={`QR code with the WireGuard configuration for ${issued.name}`} width="232" height="232" />}
    <div>
      <h3>Three steps on the device</h3>
      <ol><li>Install the WireGuard app.</li><li>Add a tunnel from the QR code or from the file.</li><li>Turn the tunnel on. The device then appears as connected.</li></ol>
      <div className="hz-actions"><button type="button" className="button primary" onClick={() => downloadIssued(issued)}><Icon name="download" />Download .conf file</button>
        <button type="button" className="button secondary" onClick={onDone}>Done</button></div>
    </div>
  </div>;
}

const once = "This is the only time it is shown. The router does not keep the private key of a device.";

function RemoteDevice({ peer, live, busy, onManage }: { peer: WireGuardPeer; live?: PeerLive; busy: boolean; onManage: () => void }) {
  const { saving, applyConfig } = useRouter();
  const online = peer.enabled && live?.online === true;
  const toggle = () => void applyConfig(next => {
    const selected = next.wireguard.peers?.find(item => item.id === peer.id);
    if (!selected) throw new Error("This device no longer exists.");
    assertUnchanged(peer, selected);
    selected.enabled = !peer.enabled;
  }, `${peer.name} ${peer.enabled ? "disabled" : "enabled"}.`);
  return <li className={`hz-member ${online ? "is-on" : ""} ${peer.enabled ? "" : "is-paused"}`}>
    <header><Sign icon={deviceIcon(peer.name)} tone={online ? "good" : "neutral"} /><PowerSwitch label={`Access for ${peer.name}`} checked={peer.enabled} disabled={busy} onChange={toggle} /></header>
    <h3>{peer.name}</h3><State tone={online ? "good" : "off"}>{!peer.enabled ? "Disabled" : online ? "Connected" : "Not connected"}</State>
    <dl><div><dt>Tunnel IP</dt><dd><code>{peerAddress(peer, live)}</code></dd></div><div><dt>Last handshake</dt><dd>{ago(live?.last_handshake_epoch)}</dd></div>
      <div><dt>Received</dt><dd>{bytes(live?.rx_bytes || 0)}</dd></div><div><dt>Sent</dt><dd>{bytes(live?.tx_bytes || 0)}</dd></div></dl>
    <button type="button" className="hz-setting-open" disabled={saving} aria-label={`Manage ${peer.name}`} onClick={event => { event.currentTarget.focus({ preventScroll: true }); onManage(); }}>Manage<Icon name="arrow" /></button>
  </li>;
}

/** Asks for a name, and answers with the finished configuration in the same window. */
function AddDevice({ preview, issued, setIssued, onClose }: {
  preview: ReturnType<typeof useProvisioning>; issued: IssuedConfiguration | null;
  setIssued: (value: IssuedConfiguration | null) => void; onClose: () => void;
}) {
  const { config, runtime, locked, load, setError } = useRouter();
  const [created, setCreated] = useState(false);
  const [working, setWorking] = useState(false);
  const [ip, setIP] = useState("");
  const [typed, setTyped] = useState("");
  const wanOff = config.wan.enabled === false, usual = defaultEndpoint(config), busy = locked || working;
  const { endpoint, problem: endpointProblem } = endpointOf(typed, config.wireguard.listen_port);
  const addressProblem = tunnelAddressProblem(ip, config);
  const cannotAdd = wanOff || Boolean(preview?.error || endpointProblem || addressProblem);

  const add = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy || cannotAdd || !(endpoint || usual)) return;
    const form = event.currentTarget, name = String(new FormData(form).get("name") ?? "").trim();
    setWorking(true);
    setError("");
    try {
      const response = await apiFetch("/api/v1/wireguard/peers", { method: "POST",
        body: JSON.stringify({ name, ...(ip.trim() && { client_ip_address: ip.trim() }), ...(endpoint && { server_endpoint: endpoint }) }) });
      if (!response.ok) throw new Error(await responseError(response, "Failed to add the device"));
      try {
        const next = await readIssued(response, config.revision);
        setIssued(next);
        setCreated(true);
        downloadIssued(next);
      } finally { await load(); }
    } catch (e) { setError(e instanceof Error ? e.message : "Failed to add the device"); }
    finally { setWorking(false); }
  };

  if (created && issued) return <Dialog key="done" wide title={`Configuration for ${issued.name}`} lead={<><p>Scan the code with the WireGuard app, or import the file.</p><p>{once}</p></>} className="hz-issued" onClose={onClose}>
    <div className="hz-dialog-body"><Handover issued={issued} onDone={() => { setIssued(null); onClose(); }} /></div></Dialog>;

  return <Dialog key="form" title="Add a remote device" lead="The router creates the keys and a configuration that is ready to import." busy={working} onClose={onClose}>
    <form onChange={trackFormEdits} onSubmit={event => void add(event)}>
      <div className="hz-dialog-body">
        <Field label="Device name"><input name="name" disabled={busy} maxLength={64} pattern={SAFE_NAME} title="Letters, numbers, spaces and . _ ( ) / -" placeholder="MacBook Air" autoComplete="off" required /></Field>
        {!usual && <Field label="Server address" hint={endpointProblem || "The public address of this router. The port may be left out."}><input value={typed} onChange={event => setTyped(event.target.value)} disabled={busy} required aria-invalid={Boolean(endpointProblem)} list="wg-endpoints" placeholder="vpn.example.com" autoComplete="off" /></Field>}
        <datalist id="wg-endpoints">{runtime.public_ip && <option value={`${runtime.public_ip}:${config.wireguard.listen_port}`}>Current public address</option>}</datalist>
        <Readings label="The device will get" compact>
          <Reading label="Tunnel IP" mono>{ip.trim() && !addressProblem ? ip.trim() : preview?.client_ip || "Unavailable"}</Reading>
          <Reading label="Connects to" mono className="is-long">{breakable(endpoint && !endpointProblem ? endpoint : preview?.server_endpoint || usual || "Not set")}</Reading>
        </Readings>
        <Fold summary="Choose the address yourself" note="Optional">
          <div className="hz-fields">
            <Field label="Fixed tunnel IP" hint={addressProblem || "Empty means the next free one."}><input value={ip} onChange={event => setIP(event.target.value)} disabled={busy} placeholder={preview?.client_ip} aria-invalid={Boolean(addressProblem)} inputMode="decimal" autoComplete="off" /></Field>
            {usual && <Field label="Server address" hint={endpointProblem || "Empty means the Dynamic DNS name."}><input value={typed} onChange={event => setTyped(event.target.value)} disabled={busy} placeholder={usual} aria-invalid={Boolean(endpointProblem)} list="wg-endpoints" autoComplete="off" /></Field>}
          </div>
        </Fold>
        {wanOff && <p className="hz-hint">Turn on the Internet connection before adding a remote device.</p>}
        {!usual && <p className="hz-hint">No Dynamic DNS name is saved. If your public address changes, devices lose the router. <PageLink to="cloudflare">Open Dynamic DNS</PageLink></p>}
        {preview?.error && <p className="hz-error" role="alert">{preview.error}</p>}
      </div>
      <footer><span className="hz-spacer" /><button className="button primary" disabled={busy || cannotAdd || !(endpoint || usual)} type="submit">{working ? "Generating" : "Generate and download"}</button></footer>
    </form>
  </Dialog>;
}

function PortAndAddress() {
  const { config } = useRouter();
  const { listen_port: port, address } = config.wireguard;
  /** The trusted network that has to move together with the tunnel, or null. */
  const moved = (latest: typeof config, next: string) => {
    const before = networkOf(latest.wireguard.address), after = networkOf(next);
    return before && after && before !== after && latest.trusted_networks.some(item => networkOf(item) === before) ? { before, after } : null;
  };
  return <DraftSetting icon="plug" title="Port and address" span={6} value={<>UDP {port}</>} note={<>{address} in the tunnel</>}
    lead="Change them only when something else needs the same port or range." label="Save port and address" success="WireGuard port and address saved."
    read={next => ({ port: String(next.wireguard.listen_port), address: next.wireguard.address })}
    validate={draft => tunnelProblem(Number(draft.port), draft.address.trim(), config)}
    write={(next, draft) => {
      const move = moved(next, draft.address.trim());
      next.wireguard = { ...next.wireguard, listen_port: Number(draft.port), address: draft.address.trim() };
      if (move) next.trusted_networks = next.trusted_networks.map(item => networkOf(item) === move.before ? move.after : item);
    }}>
    {(draft, change) => { const move = moved(config, draft.address.trim()); return <>
      <div className="hz-fields">
        <Field label="Listen port (UDP)" hint="The only port this router opens to the Internet."><input type="number" min={1024} max={65535} required value={draft.port} onChange={event => change({ ...draft, port: event.target.value })} /></Field>
        <Field label="Address in the tunnel" hint="The router's own address and the size of the range."><input required autoComplete="off" value={draft.address} onChange={event => change({ ...draft, address: event.target.value })} /></Field>
      </div>
      {(draft.port !== String(port) || draft.address.trim() !== address) && (config.wireguard.peers?.length ?? 0) > 0 && <p className="hz-hint">Devices added earlier keep calling the old address and port. After saving, make a new configuration for each of them under Manage.{move && ` The trusted network ${move.before} becomes ${move.after} with the same save.`}</p>}
    </>; }}
  </DraftSetting>;
}

export default function WireGuard() {
  const { config, runtime, locked, load, applyConfig, setError } = useRouter();
  const { wireguard } = config, peers = wireguard.peers ?? [];
  const preview = useProvisioning(config.revision);
  const [stored, setIssued] = useState<IssuedConfiguration | null>(null);
  const [working, setWorking] = useState(false);
  const [managed, setManaged] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const busy = locked || working;

  const issued = stored && (config.revision === stored.revision || peers.some(peer => peer.id === stored.peerId && (!stored.publicKey || peer.public_key === stored.publicKey))) ? stored : null;
  const wanOff = config.wan.enabled === false;
  const needsSetup = !wireguard.enabled && preview?.server_key_configured === false;
  const setupUnknown = !wireguard.enabled && typeof preview?.server_key_configured !== "boolean";
  const usual = defaultEndpoint(config);
  const liveOf = (peer: WireGuardPeer) => peer.public_key ? runtime.wireguard_peers?.find(item => item.public_key === peer.public_key) : undefined;
  const enabled = peers.filter(peer => peer.enabled).length, connected = runtime.wireguard_active_peers ?? 0;
  const traffic = runtime.wireguard_peers?.reduce((sum, peer) => sum + (peer.rx_bytes || 0) + (peer.tx_bytes || 0), 0);
  const selected = managed === null ? undefined : peers.find(peer => peer.id === managed);

  // The new configuration stands above everything else until it is put away.
  const show = () => { setManaged(null); requestAnimationFrame(() => document.getElementById("wg-issued")?.scrollIntoView({ behavior: "smooth", block: "center" })); };

  async function run(failure: string, action: () => Promise<void>) {
    setWorking(true);
    setError("");
    try { await action(); }
    catch (e) { setError(e instanceof Error ? e.message : failure); }
    finally { setWorking(false); }
  }

  const reissue = async (peer: WireGuardPeer, server: string) => {
    if (!await confirmAction(`Generate a new configuration for ${peer.name}? The previous configuration for this device will stop working.`, { title: "Replace the configuration", confirmLabel: "Generate new configuration", danger: true })) return;
    await run("Failed to generate the configuration", async () => {
      const response = await apiFetch(`/api/v1/wireguard/peers/${encodeURIComponent(peer.id)}/configuration`, { method: "POST", body: JSON.stringify(server ? { server_endpoint: server } : {}) });
      if (!response.ok) throw new Error(await responseError(response, "Failed to generate the configuration"));
      try { setIssued(await readIssued(response, config.revision)); show(); }
      finally { await load(); }
    });
  };

  const remove = async (peer: WireGuardPeer) => {
    if (busy || !await confirmAction(`This permanently removes ${peer.name}. Its configuration and QR code will stop working.`, { title: `Delete ${peer.name}?`, confirmLabel: "Delete", danger: true })) return;
    await run("Failed to delete the device", async () => {
      const response = await apiFetch(`/api/v1/wireguard/peers/${encodeURIComponent(peer.id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error(await responseError(response, "Failed to delete the device"));
      if (stored?.peerId === peer.id) setIssued(null);
      setManaged(null);
      await load();
    });
  };

  const tone = wireguard.enabled ? "good" : "off";
  return <div id="wireguard">
    <PageScene tone={tone} lead={<p>Encrypted access to this router and your network from anywhere. It is the only way in from the Internet.</p>}
      power={{ label: "Enable WireGuard", checked: wireguard.enabled, disabled: busy || (!wireguard.enabled && (wanOff || needsSetup)),
        note: wireguard.enabled ? undefined : wanOff ? <>Turn on the Internet connection under <PageLink to="network">LAN & DHCP</PageLink> first.</>
          : needsSetup ? <span id="wg-setup-note">The first device creates the keys and turns WireGuard on.</span> : setupUnknown ? "The set-up status could not be read. Turning it on checks the saved configuration first." : "The devices below keep their settings.",
        onChange: () => void applyConfig(next => { assertUnchanged(wireguard.enabled, next.wireguard.enabled); next.wireguard.enabled = !wireguard.enabled; }, `WireGuard ${wireguard.enabled ? "disabled" : "enabled"}.`) }}
      facts={<>
        <Reading label="Devices connect to" note={usual ? "Your Dynamic DNS name" : <PageLink to="cloudflare">Set up a name</PageLink>}>{breakable(usual.replace(/:\d+$/, "") || "No name yet")}</Reading>
        <Reading label="Port" note="UDP, open to the Internet">{wireguard.listen_port}</Reading>
        <Reading label="Address in the tunnel" note={wireguard.interface}>{wireguard.address}</Reading>
        <Reading label="Traffic" note="Since the last restart">{traffic === undefined ? "Unavailable" : bytes(traffic)}</Reading>
      </>}>
      <State tone={tone}>{wireguard.enabled ? "Interface enabled" : "Interface disabled"}</State>
      <strong>{connected} <small>of {enabled}</small></strong>
      <p>Devices connected</p>
      {needsSetup && !wanOff && <button type="button" className="button primary" aria-describedby="wg-setup-note" disabled={busy} onClick={() => setAdding(true)}>Set up WireGuard</button>}
    </PageScene>

    <div className="hz-page">
      {issued && !adding && <Section title={`Configuration for ${issued.name}`} icon="code" tone="good" id="wg-issued" className="hz-issued" lead={once}><Handover issued={issued} onDone={() => setIssued(null)} /></Section>}

      <Section bare title="Remote devices"
        action={peers.length > 0 && <button type="button" className="button primary" disabled={busy} onClick={event => { event.currentTarget.focus(); setAdding(true); }}><Icon name="plus" />Add a device</button>}>
        <ul className="hz-members">
          {peers.map(peer => <RemoteDevice key={peer.id} peer={peer} live={liveOf(peer)} busy={busy} onManage={() => setManaged(peer.id)} />)}
          {peers.length === 0 && <li><button type="button" className="hz-newcomer" disabled={busy} onClick={event => { event.currentTarget.focus(); setAdding(true); }}><Sign icon="plus" />Add the first device</button></li>}
        </ul>
      </Section>

      <PortAndAddress />
      <OutboundTunnel />
    </div>

    {adding && <AddDevice preview={preview} issued={issued} setIssued={setIssued} onClose={() => setAdding(false)} />}
    {selected && <WireGuardPeerDetails key={`${selected.id}:${selected.name}`} peer={selected} busy={busy} issued={issued?.peerId === selected.id} live={liveOf(selected)}
      onReissue={server => void reissue(selected, server)} onDelete={() => void remove(selected)} onShow={show} onClose={() => setManaged(null)} />}
  </div>;
}
