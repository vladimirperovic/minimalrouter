import type { FirewallCustomRule, RouterConfig } from "../api-types";
import type { DeviceProfile } from "./deviceProfiles";
import { rulesInOrder, ruleScope, validLANSource as inside } from "./firewall";

type Flow = { source: string; destination: string; protocol: string; port: number };
type Verdict = [verdict: string, reason: string, rule?: FirewallCustomRule];

function zoneOf(config: RouterConfig, ip: string) {
  const { lan, wireguard, firewall } = config, segments = (firewall.extra_lans ?? []).filter(item => item.enabled);
  if (ip === lan.ip_address || (wireguard.enabled && ip === wireguard.address.split("/")[0]) || segments.some(item => ip === item.router_address?.split("/")[0])) return "router";
  if (inside(ip, lan.cidr)) return "lan";
  if (wireguard.enabled && inside(ip, wireguard.address)) return "wireguard";
  const segment = segments.find(item => inside(ip, item.cidr));
  if (segment) return `segment:${segment.id}`;
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|0\.|169\.254\.|2(2[4-9]|[3-5]\d)\.)/.test(ip) ? "unknown" : "wan";
}

const matches = (rule: FirewallCustomRule, flow: Flow) => rule.enabled && inside(rule.src_ip || "", "0.0.0.0/0") && (!rule.src_ip || inside(flow.source, rule.src_ip.includes("/") ? rule.src_ip : `${rule.src_ip}/32`))
  && (rule.protocol === "any" || (rule.protocol === flow.protocol && (flow.protocol === "icmp" || rule.dst_port === flow.port)));

/** The same questions in the same order as on the router, for the rules of the demo. */
function decide(config: RouterConfig, flow: Flow, from: string, to: string): Verdict {
  if (from === "unknown" || to === "unknown" || from === "router") return ["unknown", "This address needs live routing/interface context outside the supported configured topology."];
  if (from === to && from !== "wan") return ["not_routed", "Devices in the same configured subnet normally communicate directly; router forwarding rules do not protect that path."];
  if (from === "wan") return ["unknown", "WAN anti-spoof routing checks and WireGuard endpoint rate limits require live ingress context. New non-WireGuard WAN traffic is denied by configured policy."];
  const rules = rulesInOrder(config);
  if (to === "router") {
    if (from.startsWith("segment:")) return flow.protocol === "icmp" ? ["allow", "Isolated segments may ping the router."] : ["deny", "Isolated segments cannot reach router services."];
    if (flow.port === 53 && flow.protocol !== "icmp") return ["allow", "Router DNS is permitted from LAN and authenticated WireGuard; listener availability is not tested."];
    if (flow.protocol === "tcp" && [22, config.system.https_port].includes(flow.port)) return config.trusted_networks.some(network => inside(flow.source, network))
      ? ["allow", "Management port is allowed by packet policy; trusted networks and authentication still apply."]
      : ["deny", `${flow.port === 22 ? "SSH" : "The dashboard"} is accepted only from trusted management networks.`];
    if (from === "lan" && (flow.protocol === "icmp" || (flow.protocol === "udp" && flow.port === 67))) return ["allow", "Essential LAN router service is permitted."];
    if (from === "lan" && config.squid_proxy.enabled && flow.protocol === "tcp" && flow.port === (config.squid_proxy.port || 3128)) return ["allow", "LAN access to the configured proxy listener is permitted."];
    const rule = from === "lan" ? rules.find(item => item.direction === "input" && item.action === "allow" && matches(item, flow)) : undefined;
    return rule ? ["allow", "Matching custom router-input allowance.", rule] : ["deny", "No router-input allowance matches this new flow."];
  }
  if ((config.adguard.device_profiles as DeviceProfile[] | undefined)?.some(profile => profile.enabled && profile.ip_addresses.includes(flow.source)))
    return ["unknown", "This device has a schedule. Its dynamic DNS destination sets and router-time enforcement must be inspected before deciding."];
  const rule = from === "lan" ? rules.find(item => item.direction === "forward" && matches(item, flow) && (ruleScope(item) === "all" || to === "wan")) : undefined;
  if (rule?.action === "deny") return ["deny", "Matching custom deny, the first of your rules that applies. It also ends established connections.", rule];
  if (config.squid_proxy.enabled && config.squid_proxy.restricted_ips?.some(client => client.enabled && client.ip_address === flow.source)) return ["deny", "Proxy restriction blocks direct forwarded traffic from this address."];
  if (from.startsWith("segment:")) return ["deny", "Isolated segments cannot initiate routed connections."];
  if (to.startsWith("segment:")) {
    const open = (config.firewall.extra_lans ?? []).some(item => item.enabled && `segment:${item.id}` === to && item.dst_ip === flow.destination && item.dst_port === flow.port && (item.protocol || "tcp") === flow.protocol && item.allow_from.some(source => inside(flow.source, source)));
    return open ? ["allow", "The isolated-segment service ACL permits this source, destination and port."] : ["deny", "The isolated-segment service ACL does not allow this flow."];
  }
  if (to === "wan") return !config.wan.enabled ? ["deny", "WAN is disabled."] : rule ? ["allow", "Matching custom WAN allowance, the first of your rules that applies. Blocks below it do not.", rule]
    : ["allow", "Default configured egress allows this source toward WAN, after earlier restrictions."];
  return ["allow", "Authenticated WireGuard devices reach the local network."];
}

export function demoFirewallExplanation(config: RouterConfig, query: URLSearchParams) {
  const flow: Flow = { source: query.get("source_ip") ?? "", destination: query.get("destination_ip") ?? "", protocol: query.get("protocol") ?? "", port: Number(query.get("port")) };
  if (![flow.source, flow.destination].every(ip => inside(ip, "0.0.0.0/0") && ip && !ip.includes("/"))) return { status: 400, body: { error: "source_ip and destination_ip must be IPv4 addresses" } };
  const source_zone = zoneOf(config, flow.source), forward = source_zone === "wireguard" ? config.firewall.port_forwards?.find(item => item.enabled && item.external_port === flow.port && [flow.protocol, "both"].includes(item.protocol)) : undefined;
  if (forward) { flow.destination = forward.internal_ip; flow.port = forward.internal_port; }
  const destination_zone = zoneOf(config, flow.destination), [verdict, reason, rule] = decide(config, flow, source_zone, destination_zone);
  return { status: 200, body: { revision: config.revision, checked_at: new Date().toISOString(), basis: "demo", verdict, rule_id: rule?.id, source_zone, destination_zone,
    reason: forward ? `Tunnel DNAT maps to ${forward.internal_ip}:${forward.internal_port}. ${reason}` : reason, limitations: ["This is the demo. It reads the demo rules, no packet was sent."] } };
}
