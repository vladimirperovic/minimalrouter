import type { RouterConfig } from "../api-types";
import type { ChangePreview } from "./changeReview";

type Named = { id: string; name?: string };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function changed<T extends Named>(before: T[], after: T[], text: (item: T) => string, line: (kind: "Add" | "Remove" | "Change", now: string, was: string) => string): string[] {
  return [
    ...after.flatMap(item => { const old = before.find(other => other.id === item.id); return !old ? [line("Add", text(item), "")] : same(old, item) ? [] : [line("Change", text(item), text(old))]; }),
    ...before.filter(item => !after.some(other => other.id === item.id)).map(item => line("Remove", text(item), "")),
  ];
}

/** The demo's stand-in for the router's own review: the same lines for the parts people try first. */
export function demoReview(now: RouterConfig, next: RouterConfig, confirmation: boolean): ChangePreview {
  const sections: [string, unknown, unknown][] = [
    ["System / management", now.system, next.system], ["WAN / PPPoE", now.wan, next.wan], ["LAN", now.lan, next.lan], ["DHCP / DNS", [now.dhcp, now.dns], [next.dhcp, next.dns]], ["Firewall", now.firewall, next.firewall],
    ["WireGuard", [now.wireguard, now.wg_client], [next.wireguard, next.wg_client]], ["Dynamic DNS / tunnel", now.cloudflare, next.cloudflare], ["Squid proxy", now.squid_proxy, next.squid_proxy], ["DNS filtering / device profiles", now.adguard, next.adguard],
    ["QoS", now.qos, next.qos], ["Traffic accounting", now.accounting, next.accounting], ["Wi-Fi", now.wifi, next.wifi], ["Trusted management networks", now.trusted_networks, next.trusted_networks],
  ];
  const changes = sections.filter(([, a, b]) => !same(a, b)).map(([name]) => name);
  const fields: [string, unknown, unknown][] = [
    ["LAN gateway", now.lan.ip_address, next.lan.ip_address], ["DHCP enabled", now.dhcp.enabled, next.dhcp.enabled], ["Pool start", now.dhcp.range_start, next.dhcp.range_start], ["Pool end", now.dhcp.range_end, next.dhcp.range_end], ["Lease duration", now.dhcp.lease_time, next.dhcp.lease_time],
    ["Upstream DNS", now.dhcp.dns_servers.join(", "), next.dhcp.dns_servers.join(", ")], ["WAN enabled", now.wan.enabled, next.wan.enabled], ["WAN interface", now.wan.interface, next.wan.interface], ["WAN MTU", now.wan.mtu, next.wan.mtu],
  ];
  const names = (config: RouterConfig) => (config.dns?.records ?? []).map(record => ({ id: record.name, ip: record.ip }));
  const devices = (config: RouterConfig) => (config.adguard.exempt_devices ?? []).map(device => ({ id: device.ip_address, name: device.hostname }));
  const network = [
    ...fields.filter(([, a, b]) => a !== b).map(([name, a, b]) => `${name}: ${a} → ${b}`), ...(now.wan.username === next.wan.username ? [] : ["PPPoE username: changed"]),
    ...changed(now.dhcp.static_leases, next.dhcp.static_leases, item => `${item.hostname} / ${item.mac} / ${item.ip_address}`, (kind, text, was) => kind === "Change" ? `Reservation changed: ${was} → ${text}` : `Reservation ${kind === "Add" ? "added" : "removed"}: ${text.replaceAll(" / ", " · ")}`),
    ...changed(names(now), names(next), item => `${item.id} → ${item.ip}`, (kind, text, was) => kind === "Change" ? `Local DNS ${text.split(" → ")[0]}: ${was.split(" → ")[1]} → ${text.split(" → ")[1]}` : `Local DNS ${kind === "Add" ? "added" : "removed"}: ${text}`),
    ...changed(devices(now), devices(next), item => `${item.name} · ${item.id}`, (kind, text) => `DNS protection exemption ${kind === "Remove" ? "removed" : "added"}: ${text}`),
  ];
  const rules = (config: RouterConfig) => config.firewall.custom_rules, order = (config: RouterConfig) => rules(config).filter(rule => rules(now).some(other => other.id === rule.id) && rules(next).some(other => other.id === rule.id)).map(rule => rule.id);
  const firewall = [
    ...changed(rules(now), rules(next), rule => `${rule.name}: ${rule.action} ${rule.direction} ${rule.protocol}/${rule.dst_port} from ${rule.src_ip ?? ""}, scope ${rule.scope ?? (rule.direction === "forward" && rule.action === "deny" ? "wan" : "all")}, enabled=${rule.enabled}`, (kind, text, was) => kind === "Change" ? `Change ${was} → ${text}` : `${kind} ${text}`),
    ...(same(order(now), order(next)) ? [] : [`New rule order, the first match decides: ${rules(next).map(rule => rule.name).join(", ")}`]),
    ...changed(now.firewall.port_forwards, next.firewall.port_forwards, item => `${item.name}: ${item.protocol}/${item.external_port} → ${item.internal_ip}:${item.internal_port}, enabled=${item.enabled}`, (kind, text) => `${kind} tunnel forward ${kind === "Remove" ? text.split(":")[0] : text}`),
    ...(same(now.firewall.extra_lans, next.firewall.extra_lans) ? [] : ["Isolated-segment access policy changes; review source networks and destination services."]),
  ];
  return {
    changes, network_changes: network, firewall_changes: firewall, requires_confirmation: confirmation, ...(confirmation && { rollback_seconds: 60 }),
    risk: confirmation ? "high" : changes.some(name => ["WAN / PPPoE", "Firewall", "WireGuard", "DHCP / DNS", "QoS"].includes(name)) ? "medium" : "low",
    expected_interruption: changes.length === 0 ? "No effective configuration changes detected." : confirmation ? "Management connectivity may change. The candidate is provisional until confirmed." : "No management interruption expected. Affected services may restart briefly.",
  };
}
