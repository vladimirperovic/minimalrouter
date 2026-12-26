import type { FirewallCustomRule, PortForwardRule, RouterConfig } from "../api-types";

export type FirewallStatus = {
  demo?: boolean;
  revision: number;
  runtime: {
    available: boolean;
    observed_at: string | null;
    default_deny: boolean;
    policies: Record<string, string>;
    loaded_revision: number | null;
    revision_matches: boolean;
    configuration_match: string;
  };
  rules: Array<{
    id: string;
    name: string;
    scope: string;
    packets: number | null;
    last_increase_observed_at: string | null;
  }>;
  warnings: string[];
  pending_transaction: { id: string; state: string } | null;
  engine: { recovery_required?: boolean; apply_in_progress?: boolean };
};
export function ruleScope(rule: FirewallCustomRule) {
  return rule.direction === "input"
    ? "router"
    : rule.action === "allow" || rule.scope === "wan"
      ? "wan"
      : "all";
}
export const scopeLabel = (rule: FirewallCustomRule) =>
  ({
    router: "This router",
    wan: "The Internet",
    all: "Everything outside the local network",
  })[ruleScope(rule)];
export const serviceLabel = (rule: { protocol: string; dst_port?: number }) =>
  rule.protocol === "any"
    ? "all traffic"
    : rule.protocol === "icmp"
      ? "ping (ICMP)"
      : `${rule.protocol.toUpperCase()} port ${rule.dst_port || "?"}`;
/** The rules in the order in which the router reads them. Until someone puts them in order, every block comes first. */
export function rulesInOrder(config: RouterConfig): FirewallCustomRule[] {
  const rules = config.firewall.custom_rules || [];
  return config.firewall.rule_order === "listed"
    ? rules
    : [
        ...rules.filter((r) => r.action === "deny"),
        ...rules.filter((r) => r.action !== "deny"),
      ];
}
/** Saves an order. From then on the first rule that matches decides. */
export function setRuleOrder(config: RouterConfig, ids: string[]) {
  const rules = rulesInOrder(config);
  if (
    rules.length !== ids.length ||
    rules.some((rule) => !ids.includes(rule.id))
  )
    throw new Error(
      "The rules changed in another session. Review the current list and set the order again.",
    );
  config.firewall.custom_rules = ids.map(
    (id) => rules.find((rule) => rule.id === id)!,
  );
  config.firewall.rule_order = "listed";
}
/** An allow towards the Internet only matters above a block, so that is where it is put. */
export function placeRule(config: RouterConfig, rule: FirewallCustomRule) {
  const others = rulesInOrder(config).filter((item) => item.id !== rule.id);
  if (rule.action === "allow" && rule.direction === "forward") {
    config.firewall.custom_rules = [rule, ...others];
    config.firewall.rule_order = "listed";
  } else config.firewall.custom_rules = [...others, rule];
}
/** What a rule does, in one sentence. */
export const ruleSentence = (rule: FirewallCustomRule, device = "") =>
  `${rule.action === "deny" ? "Blocks" : "Allows"} ${serviceLabel(rule)} from ${
    device || rule.src_ip || "every device on the local network"
  } to ${
    {
      router: "this router",
      wan: "the Internet",
      all: "everything outside the local network, tunnels included",
    }[ruleScope(rule)]
  }.`;
export const safeRuleName = (value: string) =>
  /^[\p{L}\p{N}][\p{L}\p{N} ._()/-]{0,63}$/u.test(value);
function ipv4(value: string): number | null {
  const parts = value.split(".");
  if (
    parts.length !== 4 ||
    parts.some((p) => !/^(0|[1-9]\d{0,2})$/.test(p) || +p > 255)
  )
    return null;
  return parts.reduce((n, p) => (n * 256 + +p) >>> 0, 0);
}
export function validLANSource(value: string, lan: string) {
  if (!value) return true;
  const source = value.split("/"),
    network = lan.split("/");
  if (source.length > 2 || network.length !== 2) return false;
  const ip = ipv4(source[0]),
    net = ipv4(network[0]);
  const bits =
    source.length === 1 ? 32 : /^\d{1,2}$/.test(source[1]) ? +source[1] : -1;
  const prefix = +network[1];
  if (
    ip === null ||
    net === null ||
    bits < prefix ||
    bits > 32 ||
    prefix < 0 ||
    prefix > 32
  )
    return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ip & mask) === (net & mask);
}
export function validateRule(rule: FirewallCustomRule, config: RouterConfig) {
  if (!safeRuleName(rule.name))
    return "Give the rule a name of 1 to 64 characters: letters, digits, spaces and . _ ( ) / -. Start with a letter or digit.";
  if (!validLANSource(rule.src_ip || "", config.lan.cidr))
    return `Source must be an IPv4 address or subnet within ${config.lan.cidr}. Leave blank for all LAN devices.`;
  if (rule.direction === "input" && rule.action === "deny")
    return "Router-input denies are unavailable because they can lock out management.";
  if (
    rule.direction === "input" &&
    config.system.management_access === "wireguard_only"
  )
    return "LAN input allowances are unavailable while management is WireGuard-only.";
  if (
    (rule.protocol === "tcp" || rule.protocol === "udp") &&
    (!Number.isInteger(rule.dst_port) ||
      rule.dst_port! < 1 ||
      rule.dst_port! > 65535)
  )
    return "Destination port must be between 1 and 65535.";
  return "";
}
const transports = (protocol: string) =>
  protocol === "both" ? ["tcp", "udp"] : [protocol];
/** What is wrong with a forward, in one sentence, or an empty string. The same limits as on the router. */
export function forwardProblem(rule: PortForwardRule, config: RouterConfig) {
  if (!safeRuleName(rule.name))
    return "Give the forward a name of 1 to 64 characters: letters, digits, spaces and . _ ( ) / -. Start with a letter or digit.";
  if (
    [rule.external_port, rule.internal_port].some(
      (port) => !Number.isInteger(port) || port < 1 || port > 65535,
    )
  )
    return "Ports must be between 1 and 65535.";
  if ([config.system.https_port, 8443].includes(rule.external_port))
    return `Port ${rule.external_port} belongs to this dashboard. Choose another tunnel port.`;
  if (
    !rule.internal_ip ||
    rule.internal_ip.includes("/") ||
    !validLANSource(rule.internal_ip, config.lan.cidr)
  )
    return `The device needs an address inside ${config.lan.cidr}.`;
  const taken = (config.firewall.port_forwards || []).find(
    (other) =>
      other.id !== rule.id &&
      other.external_port === rule.external_port &&
      transports(other.protocol).some((item) =>
        transports(rule.protocol).includes(item),
      ),
  );
  if (taken) return `${taken.name} already uses tunnel port ${rule.external_port}.`;
  if (rule.enabled && !config.wireguard.enabled)
    return "Turn on WireGuard first. Forwards are reachable only through the tunnel.";
  return "";
}
export type Preset = {
  id: string;
  /** The name of the rule it creates. */
  title: string;
  /** What is blocked, in a word or two. */
  name: string;
  note: string;
  caution?: string;
  protocol: "tcp" | "udp";
  protocols?: Array<"tcp" | "udp">;
  port: number;
  direction: "forward";
};
export const PRESETS: readonly Preset[] = [
  {
    id: "smb",
    title: "Block Windows file sharing leaving the network",
    name: "Windows file sharing",
    note: "TCP 445. Sharing at home keeps working.",
    protocol: "tcp",
    port: 445,
    direction: "forward",
  },
  {
    id: "netbios",
    title: "Block outbound NetBIOS",
    name: "NetBIOS names",
    note: "UDP 137. Name lookups of old Windows versions.",
    protocol: "udp",
    port: 137,
    direction: "forward",
  },
  {
    id: "telnet",
    title: "Block Telnet",
    name: "Telnet",
    note: "TCP 23. Remote control without encryption.",
    protocol: "tcp",
    port: 23,
    direction: "forward",
  },
  {
    id: "smtp",
    title: "Block direct outbound mail",
    name: "Direct mail",
    note: "TCP 25. Mail programs use other ports and keep working.",
    caution: "Not if you run a mail server.",
    protocol: "tcp",
    port: 25,
    direction: "forward",
  },
  {
    id: "ftp",
    title: "Block plain FTP",
    name: "Plain FTP",
    note: "TCP 21. File transfer without encryption.",
    protocol: "tcp",
    port: 21,
    direction: "forward",
  },
  {
    id: "rdp",
    title: "Block Remote Desktop leaving the network",
    name: "Remote Desktop",
    note: "TCP 3389. Through your tunnels it keeps working.",
    protocol: "tcp",
    port: 3389,
    direction: "forward",
  },
  {
    id: "dns",
    title: "Block direct external DNS",
    name: "Other DNS servers",
    note: "TCP and UDP 53. Devices have to ask this router.",
    caution: "A device with a fixed DNS server of its own finds no names.",
    protocol: "udp",
    protocols: ["udp", "tcp"],
    port: 53,
    direction: "forward",
  },
  {
    id: "dot",
    title: "Block DNS-over-TLS and DNS-over-QUIC",
    name: "Encrypted DNS",
    note: "TCP and UDP 853. DNS over HTTPS is not covered.",
    protocol: "tcp",
    protocols: ["tcp", "udp"],
    port: 853,
    direction: "forward",
  },
  {
    id: "quic",
    title: "Block QUIC",
    name: "QUIC",
    note: "UDP 443. Browsers switch to normal HTTPS.",
    caution: "Some apps may not.",
    protocol: "udp",
    port: 443,
    direction: "forward",
  },
  {
    id: "plex-relay",
    title: "Block outbound Plex service port",
    name: "Plex",
    note: "TCP 32400. A relay may still get through.",
    protocol: "tcp",
    port: 32400,
    direction: "forward",
  },
];
export const ruleNameFor = (preset: Preset) => `${preset.title} (preset)`;
export const presetRules = (rules: FirewallCustomRule[], preset: Preset) =>
  rules.filter(
    (r) =>
      r.preset_id === preset.id ||
      (!r.preset_id && r.id.startsWith(`preset-${preset.id}-`)),
  );
export function presetState(
  rules: FirewallCustomRule[],
  preset: Preset,
): "Active" | "Off" | "Modified" {
  const owned = presetRules(rules, preset),
    protocols = preset.protocols || [preset.protocol];
  if (!owned.length || owned.every((r) => !r.enabled)) return "Off";
  return owned.length === protocols.length &&
    protocols.every((protocol) =>
      owned.some(
        (r) =>
          r.enabled &&
          r.action === "deny" &&
          r.direction === "forward" &&
          r.protocol === protocol &&
          r.dst_port === preset.port &&
          !r.src_ip &&
          r.scope === "wan",
      ),
    )
    ? "Active"
    : "Modified";
}
// DNS categories, exceptions and device schedules only see lookups that reach
// the router's resolver. These presets stop LAN devices from using another
// resolver over plain DNS, DNS-over-TLS or DNS-over-QUIC, which a live test
// showed bypassed every category (e.g. `nslookup bet365.com 8.8.8.8`). Older
// releases created only the TCP 853 rule; that reads as Partial until the
// operator applies enforcement again, which adds the UDP rule.
export const DNS_ENFORCEMENT_PRESET_IDS: readonly string[] = ["dns", "dot"];
export const dnsEnforcementPresets = () =>
  PRESETS.filter((preset) => DNS_ENFORCEMENT_PRESET_IDS.includes(preset.id));

export function dnsEnforcementState(
  rules: FirewallCustomRule[],
): "Active" | "Off" | "Partial" {
  const states = dnsEnforcementPresets().map((preset) =>
    presetState(rules, preset),
  );
  if (states.every((state) => state === "Active")) return "Active";
  if (states.every((state) => state === "Off")) return "Off";
  return "Partial";
}

// Turning enforcement off pauses the owned rules, exactly like pausing the
// presets on the Firewall page, so their ownership and history are kept.
export function setDNSEnforcement(config: RouterConfig, enforced: boolean) {
  setPresets(
    config,
    Object.fromEntries(DNS_ENFORCEMENT_PRESET_IDS.map((id) => [id, enforced])),
  );
}

/** Turns suggestions on or off in one change. A suggestion that is turned off is paused, not deleted. */
export function setPresets(
  config: RouterConfig,
  wanted: Record<string, boolean>,
) {
  applyPresets(
    config,
    PRESETS.filter((preset) => wanted[preset.id] === true),
  );
  const rules = config.firewall.custom_rules || [];
  const paused = new Set(
    PRESETS.filter((preset) => wanted[preset.id] === false).flatMap((preset) =>
      presetRules(rules, preset).map((r) => r.id),
    ),
  );
  config.firewall.custom_rules = rules.map((r) =>
    paused.has(r.id) ? { ...r, enabled: false } : r,
  );
}

export function applyPresets(config: RouterConfig, presets: readonly Preset[]) {
  let rules = config.firewall.custom_rules || [];
  for (const preset of presets) {
    const owned = new Set(presetRules(rules, preset).map((r) => r.id));
    rules = rules.filter((r) => !owned.has(r.id));
    for (const protocol of preset.protocols || [preset.protocol])
      rules.push({
        id: `preset-${preset.id}-${protocol}`,
        preset_id: preset.id,
        name: ruleNameFor(preset),
        action: "deny",
        direction: "forward",
        protocol,
        src_ip: "",
        dst_port: preset.port,
        scope: "wan",
        enabled: true,
      });
  }
  config.firewall.custom_rules = rules;
}
