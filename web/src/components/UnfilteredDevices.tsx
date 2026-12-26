import { useState } from "react";
import { Dialog } from "../horizon/Dialog";
import { count } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { deviceIcon, Icon, PageLink, Row, Setting } from "../horizon/ui";
import { exemptionBlocker, exemptionsOf, MAX_DNS_EXEMPTIONS, withExemption } from "../lib/dnsExemptions";
import { knownDevices } from "../lib/knownDevices";
import { assertUnchanged, ipNumber } from "../lib/network";

type Device = { ip: string; name: string; reserved: boolean };

/**
 * dnsmasq applies its lists to every client, so a device without filtering is sent past it, straight to the
 * first upstream resolver. That is the whole feature, and its side effects belong next to the switch.
 */
export default function UnfilteredDevices() {
  const { config, leases, locked, changePending, applyConfig } = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const names = knownDevices(config, leases), exempt = exemptionsOf(config), busy = locked || changePending;
  const reserved = new Set(config.dhcp.static_leases?.map(lease => lease.ip_address));
  // A device whose reservation is gone stays in the list, so that it can still be turned off.
  const devices: Device[] = [...new Set([...exempt.map(item => item.ip_address), ...reserved])]
    .map(ip => ({ ip, name: names.get(ip) || exempt.find(item => item.ip_address === ip)?.hostname || ip, reserved: reserved.has(ip) }))
    .sort((a, b) => ipNumber(a.ip) - ipNumber(b.ip));
  const visible = devices.filter(device => `${device.name} ${device.ip}`.toLowerCase().includes(query.trim().toLowerCase()));

  const change = (device: Device, on: boolean) => void applyConfig(next => {
    const reservation = (current: typeof config) => current.dhcp.static_leases?.find(item => item.ip_address === device.ip);
    assertUnchanged(exempt, exemptionsOf(next));
    if (on) assertUnchanged(reservation(config), reservation(next));
    next.adguard = withExemption(next, device, on).adguard;
  }, on ? `${device.name} is no longer filtered.` : `${device.name} is filtered again.`);

  const named = exempt.map(item => names.get(item.ip_address) || item.hostname || item.ip_address);
  return <>
    <Setting id="dns-exempt" icon="pass" title="Devices without filtering" value={exempt.length === 0 ? "None" : exempt.length < 3 ? named.join(", ") : `${exempt.length} devices`} onOpen={() => setOpen(true)}>
      {exempt.length ? "Their lookups skip the lists" : "Every device is filtered"}</Setting>
    {open && <Dialog icon="pass" title="Devices without filtering" lead="Their lookups go past the lists, straight to the first DNS server. They also skip the rule that every device uses this DNS." onClose={() => setOpen(false)}><div className="hz-dialog-body">
      {devices.length > 6 && <div className="hz-toolbar"><label className="hz-search"><Icon name="search" /><input type="search" aria-label="Search devices" placeholder="Name or address" value={query} onChange={event => setQuery(event.target.value)} /></label>
        <span role="status">{query ? `${visible.length} of ` : ""}{count(devices.length, "device")}</span></div>}
      {devices.length === 0 && <p className="hz-empty">Give a device a fixed address under <PageLink to="network" onClick={() => setOpen(false)}>LAN & DHCP</PageLink> first, so the exception stays with the right one.</p>}
      {devices.length > 0 && visible.length === 0 && <p className="hz-empty">No device matches this search.</p>}
      {visible.length > 0 && <ul className="hz-deeds" aria-label="Devices without filtering">{visible.map(device => {
        const on = exempt.some(item => item.ip_address === device.ip), blocker = exemptionBlocker(config, device);
        return <Row key={device.ip} icon={deviceIcon(device.name)} tone={on ? "good" : "off"} title={device.name} note={[device.name !== device.ip && device.ip, blocker, on && !device.reserved && "No longer reserved"].filter(Boolean).join(". ")}
          power={{ label: `Skip DNS protection for ${device.name}`, checked: on, disabled: busy || Boolean(blocker), onChange: () => change(device, !on) }} />;
      })}</ul>}
      <p className="hz-hint">Names that only this router knows do not work there, and DNS Activity does not see these lookups. At most {MAX_DNS_EXEMPTIONS} devices.</p>
    </div></Dialog>}
  </>;
}
