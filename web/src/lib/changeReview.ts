/** What the router says about a change before anything is applied. */
export type ChangePreview = {
  changes?: string[];
  risk?: string;
  requires_confirmation?: boolean;
  rollback_seconds?: number;
  expected_interruption?: string;
  firewall_changes?: string[];
  firewall_warnings?: string[];
  network_changes?: string[];
  network_warnings?: string[];
};

const sections: Record<string, string> = {
  "System / management": "Name of the router or access to the dashboard", "WAN / PPPoE": "Internet line", LAN: "Local network", "DHCP / DNS": "Addresses and names on the local network", Firewall: "Firewall", WireGuard: "WireGuard",
  "Dynamic DNS / tunnel": "Dynamic DNS", "Squid proxy": "Web proxy", "DNS filtering / device profiles": "DNS Filter and device profiles", QoS: "Speed limits", "Traffic accounting": "Traffic per device", "Wi-Fi": "Wi-Fi", "Trusted management networks": "Trusted networks",
};

const fields: Record<string, string> = {
  "LAN gateway": "Address of the router", "LAN interface": "Port for the local network", "DHCP enabled": "Addresses for devices", "Pool start": "First address of the pool", "Pool end": "Last address of the pool", "Lease duration": "How long an address lasts",
  "Upstream DNS": "DNS servers", "WAN enabled": "Internet line", "WAN interface": "Port for the Internet", "WAN MTU": "Packet size on the Internet line (MTU)",
};

const directions: Record<string, string> = { forward: "", input: " to the router itself" };
const onOff = (value: string) => value === "true" ? "on" : value === "false" ? "off" : value;

/** `NAME: allow forward tcp/53 from 192.168.1.42, scope wan, enabled=true` in words. */
function ruleText(line: string): string | null {
  const match = line.match(/^(.*): (allow|deny) (forward|input) (\w+)\/(\d+) from (.*), scope (\w*), enabled=(true|false)$/);
  if (!match) return null;
  const [, name, action, direction, protocol, port, source, scope, enabled] = match;
  const traffic = protocol === "any" ? "everything" : `${protocol.toUpperCase()}${port === "0" ? "" : ` port ${port}`}`;
  return `${name}: ${action === "deny" ? "block" : "allow"} ${traffic} from ${source || "anywhere on the local network"}${directions[direction]}${direction === "forward" ? scope === "wan" ? " to the Internet" : " to every destination" : ""}${enabled === "true" ? "" : ", switched off"}`;
}

/** One line of the router's own review in plain words. An unknown line stays as the router wrote it. */
export function changeText(line: string): string {
  if (sections[line]) return sections[line];
  let match = line.match(/^(Add|Remove) tunnel forward (.*?)(?:: (\w+)\/(\d+) → (.*), enabled=(true|false))?$/) ?? line.match(/^(Change) tunnel forward (.*): (\w+)\/(\d+) → (.*), enabled=(true|false)$/);
  if (match) {
    const [, action, name, protocol, port, target, enabled] = match;
    return `Tunnel forward ${action === "Add" ? "added" : action === "Remove" ? "removed" : "changed"}: ${name}${protocol ? `, ${protocol === "both" ? "TCP and UDP" : protocol.toUpperCase()} port ${port} to ${target}${enabled === "true" ? "" : ", switched off"}` : ""}`;
  }
  match = line.match(/^(Add|Remove) (.*)$/);
  const rule = match && ruleText(match[2]);
  if (match && rule) return `Rule ${match[1] === "Add" ? "added" : "removed"}. ${rule}`;
  match = line.match(/^Change (.* enabled=(?:true|false)) → (.*)$/);
  if (match) {
    const before = ruleText(match[1]), after = ruleText(match[2]);
    if (before && after) return `Rule changed. ${after}. Before: ${before}`;
  }
  if (line.startsWith("Isolated-segment access policy changes")) return "Access to an isolated network changes";
  if (line.startsWith("New rule order, the first match decides: ")) return `New order of the rules, from the top: ${line.slice(41)}`;
  if ((match = line.match(/^Reservation (added|removed): (.*)$/))) return `Fixed address ${match[1]}: ${match[2].replaceAll(" · ", ", ")}`;
  if ((match = line.match(/^Reservation changed: (.*)$/))) return `Fixed address changed: ${match[1].replaceAll(" / ", ", ")}`;
  if ((match = line.match(/^Local DNS (added|removed): (.*)$/))) return `Local name ${match[1]}: ${match[2]}`;
  if ((match = line.match(/^Local DNS (.*)$/))) return `Local name ${match[1]}`;
  if ((match = line.match(/^DNS protection exemption (added|removed): (.*)$/))) return `${match[2].replace(" · ", ", ")}: ${match[1] === "added" ? "no longer filtered by DNS protection" : "filtered by DNS protection again"}`;
  if ((match = line.match(/^PPPoE (username|password): changed/))) return match[1] === "username" ? "New user name for the Internet line" : "New password for the Internet line";
  if ((match = line.match(/^([^:]+): (.*) → (.*)$/)) && fields[match[1]]) return `${fields[match[1]]}: ${onOff(match[2]) || "none"} → ${onOff(match[3]) || "none"}`;
  return line;
}

/** Notes of the router about a change or about the rules in use. */
export function warningText(line: string): string {
  let match = line.match(/^(.*): WAN egress is already allowed by default; an allow cannot override an earlier deny or device schedule\.$/);
  if (match) return `${match[1]}: the Internet is allowed anyway. In this order an allow cannot lift a block or a schedule.`;
  if ((match = line.match(/^(.*): applies to every routed destination from LAN, including tunnels and isolated segments\.$/))) return `${match[1]}: counts for every destination, also for tunnels and isolated networks.`;
  if ((match = line.match(/^(.*) and (.*) overlap: denies are evaluated before allows; identical matches may be redundant\.$/))) return `${match[1]} and ${match[2]} describe the same traffic. Blocks are read before allows, so one of them may be unnecessary.`;
  if (line.startsWith("DHCP observation is unavailable")) return "The devices on the network could not be read. Make sure that no other device uses the address.";
  if (line.startsWith("Only known DHCP collisions")) return "Only devices with an address from this router were checked. A device with a manual address could still use the same one.";
  return line;
}

export type Review = { risk: string; tone: "good" | "warning" | "bad" | "neutral"; changes: string[]; warnings: string[]; expect: string };

/** The router's review as the dashboard shows it, for a saved change and for a restore. */
export function reviewOf(preview: ChangePreview): Review {
  const details = [...preview.network_changes ?? [], ...preview.firewall_changes ?? []];
  // A section is named only where no detail already says what happens in it.
  const said = new Set<string>(details.map(line => preview.firewall_changes?.includes(line) ? "Firewall" : /^LAN /.test(line) ? "LAN" : /^(WAN|PPPoE) /.test(line) ? "WAN / PPPoE" : /^(DHCP|Pool|Lease|Upstream|Reservation|Local DNS)/.test(line) ? "DHCP / DNS" : ""));
  const names = (preview.changes ?? []).filter(name => !said.has(name));
  // The rules in use can have notes too. They belong here only when the firewall changes.
  const firewall = Boolean(preview.firewall_changes?.length || preview.changes?.includes("Firewall"));
  const seconds = preview.rollback_seconds || 90;
  const expected = preview.expected_interruption ?? "";
  const interruption = expected.startsWith("No effective") ? "" : expected.startsWith("No management interruption") || !expected ? "The dashboard stays reachable. The services concerned may restart for a moment."
    : expected.startsWith("Management connectivity may change") ? "The connection to the dashboard may change." : expected;
  return {
    risk: preview.risk === "high" ? "High risk" : preview.risk === "medium" ? "Medium risk" : preview.risk === "low" ? "Low risk" : "Risk unknown",
    tone: preview.risk === "high" ? "bad" : preview.risk === "medium" ? "warning" : preview.risk === "low" ? "good" : "neutral",
    changes: [...details, ...names].map(changeText),
    warnings: [...preview.network_warnings ?? [], ...(firewall ? preview.firewall_warnings ?? [] : [])].map(warningText),
    expect: [interruption, preview.requires_confirmation ? `Afterwards you have ${seconds} seconds to confirm that you still reach the router. Otherwise the present settings return on their own.` : ""].filter(Boolean).join(" "),
  };
}
