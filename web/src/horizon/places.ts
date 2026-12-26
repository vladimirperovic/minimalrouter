export type SectionID = "overview" | "gateway" | "network" | "firewall" | "qos" | "wireguard" | "cloudflare" | "squid"
  | "dns-filter" | "wifi" | "recovery" | "security" | "logs" | "traffic" | "dns-activity" | "about";

export type PlaceID = "overview" | "internet" | "network" | "protection" | "activity" | "system";
export type Place = { id: PlaceID; label: string; pages: Array<[id: SectionID, label: string, note: string]> };

/** Six places instead of fifteen entries. The pages of a place share one title line. */
export const places: Place[] = [
  { id: "overview", label: "Overview", pages: [["overview", "Overview", "The state of the router and the connection"]] },
  { id: "internet", label: "Internet", pages: [
    ["gateway", "Gateway Quality", "Latency, packet loss and recovery"],
    ["qos", "QoS / SQM", "Line speed and traffic shaping"],
    ["cloudflare", "DynDNS", "A fixed name for a changing address"]] },
  { id: "network", label: "Network", pages: [
    ["network", "LAN & DHCP", "Devices, addresses, DNS names and WAN"],
    ["wifi", "Wi-Fi AP", "The wireless network"],
    ["wireguard", "WireGuard", "Encrypted access from outside"]] },
  { id: "protection", label: "Protection", pages: [
    ["firewall", "Firewall", "Policy, rules and connection checks"],
    ["dns-filter", "DNS Filter", "Blocked categories and device schedules"],
    ["squid", "Squid Proxy", "Web access through a password"]] },
  { id: "activity", label: "Activity", pages: [
    ["traffic", "Traffic", "Usage by hour, month and device"],
    ["dns-activity", "DNS Activity", "Lookups, sites and risk alerts"]] },
  { id: "system", label: "System", pages: [
    ["security", "Security", "Who may sign in, and from where"],
    ["recovery", "Recovery", "Snapshots, backups and restore"],
    ["logs", "Logs", "Audit history and start-up times"],
    ["about", "About", "Version, hardware, privacy and licences"]] },
];

export const pages = places.flatMap(place => place.pages);
export const isSection = (value: string): value is SectionID => pages.some(([id]) => id === value);
export const placeOf = (section: SectionID): Place => places.find(place => place.pages.some(([id]) => id === section)) ?? places[0];
