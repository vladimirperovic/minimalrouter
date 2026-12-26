import type { ExtraNetwork, RouterConfig } from "../api-types";
import { isValidIPv4 } from "../components/deviceReservation";
import { addressInLAN, ipNumber, subnetBounds } from "./network";

// The same rules the appliance applies, checked before a save so the answer
// is a sentence next to the form. The appliance still decides.

type Bounds = { first: number; last: number };

/** Names the appliance accepts for devices, rules and networks. */
export const SAFE_NAME = "[\\p{L}\\p{N}][\\p{L}\\p{N} ._\\(\\)\\/\\-]{0,63}";
export const isSafeName = (name: string): boolean => new RegExp(`^${SAFE_NAME}$`, "u").test(name);

const dotted = (value: number): string => [24, 16, 8, 0].map(shift => Math.floor(value / 2 ** shift) % 256).join(".");
const overlap = (a: Bounds, b: Bounds): boolean => a.first <= b.last && b.first <= a.last;
const insideOf = (bounds: Bounds, address: string): boolean => isValidIPv4(address) && ipNumber(address) >= bounds.first && ipNumber(address) <= bounds.last;

/** 10.8.0.1/24 as 10.8.0.0/24, or nothing when it is not a network with room for devices. */
export function networkOf(cidr: string): string | null {
  const bounds = subnetBounds(cidr.trim());
  return bounds && `${dotted(bounds.first)}/${cidr.trim().split("/")[1]}`;
}

/** The first address of a network, the usual place for the router. */
export function firstHost(cidr: string): string {
  const bounds = subnetBounds(cidr.trim());
  return bounds ? `${dotted(bounds.first + 1)}/${cidr.trim().split("/")[1]}` : "";
}

function usableHost(cidr: string): Bounds | null {
  const [address] = cidr.split("/"), bounds = subnetBounds(cidr);
  return bounds && ipNumber(address) > bounds.first && ipNumber(address) < bounds.last ? bounds : null;
}

const enabledNetworks = (config: RouterConfig) => (config.firewall.extra_lans ?? []).filter(network => network.enabled);

/** Why the tunnel cannot use this port and address, or an empty string. */
export function tunnelProblem(port: number, address: string, config: RouterConfig): string {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return "Choose a port from 1024 to 65535.";
  if (port === config.system.https_port) return `The dashboard already uses port ${port}.`;
  const tunnel = usableHost(address);
  if (!tunnel) return "Enter the address of the router inside the tunnel and the size of the network, for example 10.8.0.1/24.";
  const lan = subnetBounds(config.lan.cidr);
  if (lan && overlap(tunnel, lan)) return `This range overlaps the local network ${networkOf(config.lan.cidr)}. Choose another one.`;
  const crossed = enabledNetworks(config).find(network => { const bounds = subnetBounds(network.cidr); return bounds && overlap(tunnel, bounds); });
  if (crossed) return `This range overlaps the isolated network ${crossed.name}. Choose another one.`;
  const router = address.split("/")[0];
  for (const peer of config.wireguard.peers ?? []) {
    if (!peer.enabled) continue;
    const own = (peer.allowed_ips ?? []).map(item => item.split("/")[0]);
    if (own.includes(router)) return `${peer.name} already uses ${router}.`;
    if (own.some(item => !insideOf(tunnel, item))) return `${peer.name} keeps its address ${own.join(", ")}, so the range must include it. Delete or disable the device first to move the tunnel.`;
  }
  return "";
}

/** A public address for remote devices. The port may be left out. */
export function endpointOf(value: string, port: number): { endpoint: string; problem: string } {
  const typed = value.trim(), endpoint = typed && !typed.includes(":") ? `${typed}:${port}` : typed;
  if (!endpoint) return { endpoint, problem: "" };
  const [host, chosen, ...rest] = endpoint.split(":");
  const numeric = /^[\d.]+$/.test(host);
  const valid = rest.length === 0 && /^\d+$/.test(chosen) && Number(chosen) >= 1024 && Number(chosen) <= 65535
    && (numeric ? isValidIPv4(host) : /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$/.test(host) && !host.includes(".."));
  return { endpoint, problem: valid ? "" : "Enter a host name or an IPv4 address, with a port from 1024 to 65535 if it differs, for example vpn.example.com:51820." };
}

/** Why this address cannot be given to a remote device, or an empty string. */
export function tunnelAddressProblem(address: string, config: RouterConfig): string {
  const wanted = address.trim().replace(/\/32$/, "");
  if (!wanted) return "";
  const tunnel = subnetBounds(config.wireguard.address), router = config.wireguard.address.split("/")[0];
  if (!tunnel || !insideOf(tunnel, wanted) || ipNumber(wanted) === tunnel.first || ipNumber(wanted) === tunnel.last || wanted === router) return `Choose a free address inside ${networkOf(config.wireguard.address)}.`;
  const owner = (config.wireguard.peers ?? []).find(peer => peer.allowed_ips?.some(item => item.split("/")[0] === wanted));
  return owner ? `${owner.name} already uses this address.` : "";
}

/** Why an isolated network cannot be used like this, or an empty string. */
export function isolatedProblem(network: ExtraNetwork, config: RouterConfig): string {
  if (!isSafeName(network.name)) return "Start the name with a letter or a number. Spaces, dots, hyphens and brackets are fine after that.";
  const { interface: port } = network;
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,14}$/.test(port) || port.startsWith("ppp")) return "Choose the network port this network is connected to.";
  const taken: Array<[string, string]> = [[config.wan.interface, "the Internet line"], [config.lan.interface, "the local network"], ["br-lan", "the local network"],
    [config.wireguard.interface, "WireGuard"], [config.wg_client?.interface ?? "", "the outbound tunnel"], [config.wifi.enabled ? config.wifi.interface : "", "Wi-Fi"]];
  const used = taken.find(([name]) => name === port);
  if (used) return `${port} already belongs to ${used[1]}.`;
  const others = enabledNetworks(config).filter(other => other.id !== network.id);
  const shared = others.find(other => other.interface === port);
  if (shared) return `${port} already belongs to ${shared.name}.`;

  const bounds = subnetBounds(network.cidr);
  if (!bounds) return "Enter the network with its size, for example 10.20.30.0/24.";
  const zones: Array<[string, string]> = [[config.lan.cidr, "the local network"], [config.wireguard.enabled ? config.wireguard.address : "", "the WireGuard tunnel"],
    ...others.map((other): [string, string] => [other.cidr, other.name])];
  const crossed = zones.find(([cidr]) => { const zone = subnetBounds(cidr); return zone && overlap(bounds, zone); });
  if (crossed) return `This network overlaps ${crossed[1]}. Choose another range.`;
  const outbound = config.wg_client?.address?.split("/")[0];
  if (outbound && insideOf(bounds, outbound)) return "This network overlaps the outbound tunnel. Choose another range.";

  const router = usableHost(network.router_address ?? "");
  if (!router || router.first !== bounds.first || router.last !== bounds.last) return `The router needs its own address in this network, for example ${firstHost(network.cidr)}.`;
  const service = network.dst_ip;
  if (!insideOf(bounds, service) || ipNumber(service) === bounds.first || ipNumber(service) === bounds.last) return "The service must have an address inside this network.";
  if (service === network.router_address?.split("/")[0]) return "The service cannot use the address of the router.";
  if (!Number.isInteger(network.dst_port) || network.dst_port < 1 || network.dst_port > 65535) return "Enter the port of the service, from 1 to 65535.";

  if (network.allow_from.length === 0) return "Choose who may reach the service. Without that nobody can.";
  const trusted = [subnetBounds(config.lan.cidr), config.wireguard.enabled ? subnetBounds(config.wireguard.address) : null].filter(zone => zone !== null);
  const seen = new Set<string>();
  for (const source of network.allow_from) {
    const range = sourceRange(source);
    if (!range || !trusted.some(zone => range.first >= zone.first && range.last <= zone.last)) return `${source || "An empty entry"} is not part of the local network or WireGuard.`;
    if (seen.has(source)) return `${source} is listed twice.`;
    seen.add(source);
  }
  return "";
}

function sourceRange(source: string): Bounds | null {
  const [address, prefix] = source.split("/");
  if (!isValidIPv4(address) || !/^\d{1,2}$/.test(prefix ?? "") || Number(prefix) > 32) return null;
  const size = 2 ** (32 - Number(prefix)), value = ipNumber(address);
  return { first: value - value % size, last: value - value % size + size - 1 };
}

/** A private range that touches nothing this router already uses. */
export function freeNetwork(config: RouterConfig): string {
  const used = [config.lan.cidr, config.wireguard.address, config.wg_client?.address, ...(config.firewall.extra_lans ?? []).map(network => network.cidr)]
    .map(cidr => subnetBounds(cidr ?? "")).filter(bounds => bounds !== null);
  for (let third = 50; third < 100; third += 1) {
    const cidr = `192.168.${third}.0/24`, bounds = subnetBounds(cidr)!;
    if (!used.some(other => overlap(bounds, other))) return cidr;
  }
  return "";
}

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
export const isHostLabel = (value: string): boolean => LABEL.test(value);
export const isDomain = (value: string): boolean => value.length <= 253 && value.split(".").every(isHostLabel);

/** Why these local names cannot be saved, or an empty string. */
export function recordsProblem(records: Array<{ name: string; ip: string }>, config: RouterConfig): string {
  const names = new Set<string>(), addresses = new Set<string>();
  const leased = new Map(config.dhcp.static_leases?.filter(item => item.hostname).map(item => [`${item.hostname}.${config.system.domain}`.toLowerCase(), item.hostname]));
  for (const { name, ip } of records) {
    const lower = name.toLowerCase();
    if (!isDomain(name) || !isValidIPv4(ip)) return "Every line needs a name such as nas.home.arpa and an IPv4 address.";
    if (lower.endsWith(".local")) return `${name} ends in .local, which phones and Macs keep for themselves. Use .home.arpa instead.`;
    if (names.has(lower)) return `${name} is listed twice.`;
    if (addresses.has(ip)) return `${ip} already has a name. One name per address is allowed.`;
    if (leased.has(lower)) return `${name} already belongs to the reservation ${leased.get(lower)}.`;
    names.add(lower);
    addresses.add(ip);
  }
  return "";
}

/** Why this automatic pool cannot be used, or an empty string. */
export function poolProblem({ range_start: start, range_end: end, lease_time: time }: { range_start: string; range_end: string; lease_time: string }, config: RouterConfig): string {
  const problem = addressInLAN(start, config) || addressInLAN(end, config);
  if (problem) return problem;
  if (ipNumber(start) > ipNumber(end)) return "The first address must come before the last one.";
  const router = ipNumber(config.lan.ip_address);
  if (router >= ipNumber(start) && router <= ipNumber(end)) return `The pool cannot contain the router itself, ${config.lan.ip_address}.`;
  const inside = config.dhcp.static_leases?.find(item => ipNumber(item.ip_address) >= ipNumber(start) && ipNumber(item.ip_address) <= ipNumber(end));
  if (inside) return `${inside.hostname || inside.mac} has the reserved address ${inside.ip_address}. Keep reservations outside the pool.`;
  const [, amount, unit] = /^(\d+)([mh])$/.exec(time) ?? [];
  const minutes = Number(amount) * (unit === "h" ? 60 : 1);
  return minutes >= 1 && minutes <= 10_080 ? "" : "A lease lasts from 1 minute to 168 hours.";
}
