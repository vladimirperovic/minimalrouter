import { useRef, useState } from "react";
import { Dialog } from "../horizon/Dialog";
import { ago, bytes, clock, moment } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { CopyButton, deviceIcon, Reading, Readings, Row, State } from "../horizon/ui";
import type { SectionID } from "../horizon/places";
import { apiFetch, responseError } from "../lib/api";
import type { DeviceProfile } from "../lib/deviceProfiles";
import { exemptionBlocker, exemptionsOf, withExemption } from "../lib/dnsExemptions";
import { assertUnchanged, addressInLAN } from "../lib/network";
import { devicesChanged, useDeviceRows } from "../lib/useDeviceRows";
import ReservationDialog from "./ReservationDialog";

const breaks = [[900, "15 min"], [3600, "1 hour"], [0, "Until resumed"]] as const;

function Copied({ label, value }: { label: string; value: string }) {
  const code = useRef<HTMLElement>(null);
  return <span className="hz-address"><code ref={code}>{value}</code><CopyButton value={value} label={`Copy ${label} ${value}`} target={code} /></span>;
}

/** One device with everything the router knows about it and everything that can be done to it. */
export default function DeviceWindow({ address, onClose }: { address: string; onClose: () => void }) {
  const { config, locked, changePending, go, tell, setError, applyConfig } = useRouter();
  const { rows, inventory, failed, incomplete, measured, observedAt, pausesKnown, pausesFailed, changePause } = useDeviceRows();
  const [busy, setBusy] = useState("");
  const [reserving, setReserving] = useState(false);
  const row = rows.find(item => item.ip === address);
  if (!row) return <Dialog icon="devices" title={address} onClose={onClose}><div className="hz-dialog-body"><p className="hz-empty" role="status">
    {!inventory && !failed ? "Loading the device." : failed ? "The device list could not be read." : "Nothing is known about this address. It has no lease, no reservation and no recent traffic."}</p></div></Dialog>;

  const { lease, reservation, pause, mac, name } = row, named = !["Unnamed device", "Unknown device", "Paused address"].includes(name);
  if (reserving) return <ReservationDialog leases={inventory?.leases ?? []} original={reservation} device={reservation ? undefined : { mac, ip_address: address, hostname: named ? name : "" }} onClose={() => setReserving(false)} />;

  const profiles = (config.adguard.device_profiles as DeviceProfile[] | undefined)?.filter(profile => profile.ip_addresses.includes(address)) ?? [];
  const exempt = exemptionsOf(config), skips = exempt.some(item => item.ip_address === address);
  const blocker = exemptionBlocker(config, { ip: address, name, reserved: Boolean(reservation) });
  const proxied = config.squid_proxy.restricted_ips?.find(client => client.ip_address === address);
  const canPause = pausesKnown && !incomplete && !row.conflict && Boolean(lease || reservation) && !addressInLAN(address, config);
  const visit = (page: SectionID, place?: string) => { onClose(); go(page, place); };

  const act = async (kind: string, work: () => Promise<unknown>, success: string) => {
    setBusy(kind);
    setError("");
    try { await work(); devicesChanged(); tell(success); }
    catch (e) { setError(e instanceof Error ? e.message : "The router did not accept this."); }
    finally { setBusy(""); }
  };
  const wake = () => act("wake", async () => {
    const response = await apiFetch("/api/v1/network/wol", { method: "POST", body: JSON.stringify({ mac }) });
    if (!response.ok) throw new Error(await responseError(response, "Wake failed"));
  }, `Wake packet sent to ${name}. This does not confirm that the device is awake.`);
  const skip = (on: boolean) => void applyConfig(next => {
    const reserved = (from: typeof config) => from.dhcp.static_leases?.find(item => item.ip_address === address);
    assertUnchanged(exempt, exemptionsOf(next));
    if (on) assertUnchanged(reserved(config), reserved(next));
    next.adguard = withExemption(next, { ip: address, name }, on).adguard;
  }, on ? `${name} is no longer filtered.` : `${name} is filtered again.`);
  const resting = locked || Boolean(busy);

  return <Dialog icon={deviceIcon(name)} tone={pause ? "warning" : row.recent ? "good" : "neutral"} title={named ? name : address} onClose={onClose}
    lead={<State tone={pause || row.conflict ? "warning" : row.recent ? "good" : "off"}>{row.conflict ? `Address conflict, held by ${lease?.mac}` : pause ? `Internet paused${pause.until_unix ? ` until ${clock(pause.until_unix * 1000)}` : ""}` : row.recent ? "Active" : row.lastSeen ? `Last traffic ${ago(row.lastSeen, observedAt).toLowerCase()}` : "No recent traffic"}</State>}>
    <div className="hz-dialog-body">
      <Readings label={`About ${name}`} compact>
        <Reading label="Address"><Copied label="IP" value={address} /></Reading>
        <Reading label="MAC">{mac ? <Copied label="MAC" value={mac} /> : "Not seen"}</Reading>
        <Reading label="Lease">{lease ? lease.expires_at ? `Until ${moment(lease.expires_at * 1000)}` : "Without an end" : incomplete ? "Unknown" : "None now"}</Reading>
        {measured && <Reading label="This month" note={row.isNew ? "First seen this month" : undefined}>{row.bytes === undefined ? "No traffic" : bytes(row.bytes)}</Reading>}
      </Readings>
      {pausesFailed && <button type="button" className="button secondary small" onClick={devicesChanged}>Retry pause status</button>}
      <ul className="hz-deeds" aria-label={`Actions for ${name}`}>
        <Row icon={pause ? "play" : "pause"} title="Internet" note={pausesFailed ? "The state could not be read" : pause ? "Paused, the local network still works" : canPause ? "Pause it for this device" : "Needs a lease or a reservation"}>
          {pause ? <button type="button" className="button primary small" disabled={resting || !pausesKnown || row.conflict} onClick={() => void act("resume", () => changePause(address, "resume"), `Internet resumed for ${name}.`)}>Resume</button>
            : breaks.map(([seconds, label]) => <button key={seconds} type="button" className="button secondary small" disabled={resting || !canPause} aria-label={`Pause ${label === "Until resumed" ? "until resumed" : `for ${label}`}`} onClick={() => void act("pause", () => changePause(address, "pause", seconds), `Internet paused for ${name}.`)}>{label}</button>)}</Row>
        {(reservation || mac) && <Row icon="pin" title="Fixed address" note={reservation ? `Always ${reservation.ip_address}` : "The address can change now"}>
          <button type="button" className="button secondary small" disabled={locked} aria-label={reservation ? `Edit reservation for ${name}` : `Reserve IP for ${name}`} onClick={() => setReserving(true)}>{reservation ? "Edit" : "Reserve"}</button></Row>}
        <Row icon="filter" title="DNS filter" note={row.conflict ? "Resolve the address conflict first" : blocker && !skips ? blocker : skips ? "Skipped by this device" : "Applies to this device"}
          power={{ label: `DNS filter for ${name}`, checked: !skips, disabled: locked || changePending || row.conflict || Boolean(blocker), onChange: on => skip(!on) }} />
        <Row icon="clock" title="Schedule" note={profiles.length ? profiles.map(profile => `${profile.name}${profile.enabled ? "" : ", off"}`).join("; ") : "No hours set"}>
          <button type="button" className="button secondary small" onClick={() => visit("dns-filter", "dns-schedules")}>Open</button></Row>
        {proxied && <Row icon="mask" title="Web proxy" note={proxied.enabled ? "The web only through the proxy" : "Restriction is off"}><button type="button" className="button secondary small" onClick={() => visit("squid")}>Open</button></Row>}
        {mac && !row.conflict && <Row icon="power" title="Wake" note="Sends a Wake-on-LAN packet"><button type="button" className="button secondary small" disabled={resting} aria-label={`Wake ${name}`} onClick={() => void wake()}>{busy === "wake" ? "Waking" : "Wake"}</button></Row>}
      </ul>
    </div>
  </Dialog>;
}
