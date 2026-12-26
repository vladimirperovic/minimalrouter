import { useRouter } from "../horizon/router";
import { PageLink, Reading, Readings, State } from "../horizon/ui";
import { managementURL } from "../lib/network";
import { ipv4NetworkOf, trustedNetworksCover } from "../lib/trustedNetworks";
import DraftSetting from "./DraftSetting";
import type { ReactNode } from "react";

type Access = "lan_and_wireguard" | "wireguard_only";
const choices: Array<[Access, string, string]> = [
  ["lan_and_wireguard", "The local network and WireGuard", "Every device on a trusted network can open the sign-in page."],
  ["wireguard_only", "Only WireGuard", "On the local network the dashboard and SSH stop answering. DNS, DHCP and the Internet keep working."],
];

/** The dashboard can be closed to the local network. The router takes that back unless access is confirmed over WireGuard. */
export default function ManagementAccess() {
  const { config } = useRouter();
  const { wireguard, trusted_networks: trusted } = config;
  const saved: Access = config.system.management_access === "wireguard_only" ? "wireguard_only" : "lan_and_wireguard";
  const tunnel = ipv4NetworkOf(wireguard.address) ?? wireguard.address, address = wireguard.address.split("/")[0];
  const needs: Array<[boolean, ReactNode]> = [
    [wireguard.enabled, <>WireGuard is on. <PageLink to="wireguard">Open WireGuard</PageLink></>],
    [(wireguard.peers ?? []).some(peer => peer.enabled), <>At least one remote device may connect. <PageLink to="wireguard">Add a device</PageLink></>],
    [trustedNetworksCover(trusted, tunnel), <>The tunnel network {tunnel} is trusted, see below.</>],
  ];
  const ready = needs.every(([met]) => met), port = config.system.https_port;

  return <DraftSetting<Access> icon="lock" span={12} value={saved === "wireguard_only" ? "WireGuard only" : "LAN and WireGuard"}
    note={<>Sign in over HTTPS on port {port}. Changes require a connection check.</>} id="sec-access" title="Who may open the dashboard" lead={<><p>The Internet never reaches the dashboard, whatever is chosen here.</p><p>After a change you confirm that you can still sign in. Without that the router returns to the previous choice on its own.</p></>}
    read={current => current.system.management_access === "wireguard_only" ? "wireguard_only" : "lan_and_wireguard"} write={(next, access) => { next.system.management_access = access; }}
    validate={access => access === "wireguard_only" && !ready ? "Not every condition for this choice is met yet." : ""} label="Save access" success="Access to the dashboard saved.">
    {(access, change, disabled) => <>
      <fieldset className="hz-picks" disabled={disabled}><legend className="sr-only">Who may open the dashboard</legend>
        {choices.map(([value, title, note]) => <label key={value} className="hz-pick"><input type="radio" name="management_access" value={value} checked={access === value} onChange={() => change(value)} />
          <span><strong>{title}</strong><small>{note}</small></span></label>)}</fieldset>
      {access === "wireguard_only" && saved !== access && <div className="hz-verdict">
        <h3>Before the local network is closed</h3>
        <ul className="hz-stack-tight">{needs.map(([met, text], i) => <li key={i} className="hz-condition"><State tone={met ? "good" : "bad"}>{met ? "Ready" : "Missing"}</State><span>{text}</span></li>)}</ul>
        <p>After saving, turn the tunnel on, open <code>https://{address}:{port}</code>, sign in and press Confirm access. It only counts when it comes through WireGuard.</p>
      </div>}
      <Readings compact label="Dashboard address">
        <Reading label="Address" mono className="is-long">{managementURL({ ...config, system: { ...config.system, management_access: access } }).replace(/\/#.*$/, "")}</Reading>
        <Reading label="Port" note="Always HTTPS. It is set during the first set-up.">{port}</Reading>
      </Readings>
    </>}
  </DraftSetting>;
}
