import { useState, type FormEvent } from "react";
import type { RouterConfig, SystemStatus, WireGuardPeer } from "../api-types";
import { Dialog } from "../horizon/Dialog";
import { ago, bytes, moment } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { Field, Reading, Readings } from "../horizon/ui";
import { assertUnchanged } from "../lib/network";
import { endpointOf, SAFE_NAME } from "../lib/segments";

export type PeerLive = NonNullable<NonNullable<SystemStatus["runtime"]>["wireguard_peers"]>[number];

export const peerAddress = (peer: WireGuardPeer, live?: PeerLive) => (live?.allowed_ips || (peer.allowed_ips || []).join(", ")).replaceAll("/32", "") || "Not assigned";

export const defaultEndpoint = (config: RouterConfig) => {
  const host = config.cloudflare.domain?.trim();
  return host ? `${host}:${config.wireguard.listen_port}` : "";
};

/** Everything about one remote device, and everything that can be done with it. */
export default function WireGuardPeerDetails({ peer, live, busy, issued, onReissue, onDelete, onShow, onClose }: {
  peer: WireGuardPeer; live?: PeerLive; busy: boolean; issued: boolean;
  onReissue: (endpoint: string) => void; onDelete: () => void; onShow: () => void; onClose: () => void;
}) {
  const { config, applyConfig } = useRouter();
  const [name, setName] = useState(peer.name);
  const [address, setAddress] = useState("");
  const { endpoint, problem } = endpointOf(address, config.wireguard.listen_port);
  const usual = defaultEndpoint(config), online = Boolean(peer.enabled && live?.online), handshake = live?.last_handshake_epoch;
  const seen = live?.endpoint || peer.endpoint;

  const rename = async (event: FormEvent) => {
    event.preventDefault();
    const next = name.trim();
    if (busy || !next || next === peer.name) return;
    await applyConfig(latest => {
      const selected = latest.wireguard.peers?.find(item => item.id === peer.id);
      if (!selected) throw new Error("This device no longer exists.");
      assertUnchanged(peer, selected);
      selected.name = next;
    }, `Device renamed to ${next}.`);
  };

  return <Dialog wide title={peer.name} closeLabel="Close device details" onClose={onClose}>
      <div className="hz-dialog-body">
        <Readings label="Device details" compact>
          <Reading label="State" tone={online ? "good" : undefined} note={peer.enabled && !online ? "Appears once the device connects" : undefined}>{!peer.enabled ? "Disabled" : online ? "Connected" : "Not connected"}</Reading>
          <Reading label="Last handshake" note={handshake ? moment(handshake * 1000) : undefined}>{ago(handshake)}</Reading>
          <Reading label="Received">{bytes(live?.rx_bytes || 0)}</Reading>
          <Reading label="Sent">{bytes(live?.tx_bytes || 0)}</Reading>
          <Reading label="Tunnel IP" mono note="Its address inside the tunnel">{peerAddress(peer, live)}</Reading>
          <Reading label="Connects from" mono note="Learned from traffic, changes with the network it is on">{seen || "Not learned yet"}</Reading>
          <Reading label="Preshared key" note="A second secret on top of the key pair">{peer.preshared_key ? "Configured" : "Not used"}</Reading>
          <Reading label="Public key" mono className="is-long" note="Identifies the device and is safe to share">{peer.public_key || "Unavailable"}</Reading>
        </Readings>

        <form className="hz-inline-form" onSubmit={event => void rename(event)}>
          <Field label="Name"><input value={name} onChange={event => setName(event.target.value)} disabled={busy} maxLength={64} pattern={SAFE_NAME} title="Letters, numbers, spaces and . _ ( ) / -" required /></Field>
          <button type="submit" className="button secondary" disabled={busy || !name.trim() || name.trim() === peer.name}>Save name</button>
        </form>

        {issued ? <div className="hz-inline-form"><p>The configuration made for this device is still open on this page. It is shown until you dismiss it.</p><button type="button" className="button secondary" onClick={onShow}>Show it</button></div>
          : <form className="hz-inline-form" onSubmit={event => { event.preventDefault(); if (!problem && (endpoint || usual)) onReissue(endpoint); }}>
            <Field label="Server address in a new configuration" hint={problem || (usual ? "Leave empty to use the Dynamic DNS name." : "No Dynamic DNS name is saved, so enter the public address of this router.")}>
              <input value={address} onChange={event => setAddress(event.target.value)} disabled={busy} placeholder={usual || "vpn.example.com:51820"} aria-invalid={Boolean(problem)} autoComplete="off" /></Field>
            <button type="submit" className="button secondary" disabled={busy || Boolean(problem) || !(endpoint || usual)}>New configuration</button>
          </form>}
        <p className="hz-hint">A new configuration brings a new key, a QR code and a file. The one on the device stops working.</p>
      </div>
      <footer>
        <button type="button" className="button quiet is-bad" disabled={busy} onClick={onDelete}>Delete device</button>
        <span className="hz-spacer" />
        <button type="button" className="button primary" onClick={onClose}>Close</button>
      </footer>
  </Dialog>;
}
