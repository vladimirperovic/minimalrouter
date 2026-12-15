import { version } from "../../package.json";
import type { DNSRiskAlert, DNSRiskException, Snapshot } from "../api-types";
import type { Boot, AuditEvent } from "./logs";
import { demoDNSRequest } from "./demoDNS";
import { ruleScope } from "./firewall";
import { demoMonthlyDevices, demoNetworkRequest } from "./demoNetwork";
import type { RouterConfig } from "../api-types";

export const isDemoMode = import.meta.env.VITE_DEMO_MODE === "true";

// Synthetic, display-only QR for the public demo. Production uses the router response.
const DEMO_QR = "data:image/png;base64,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";
if (isDemoMode && typeof window !== "undefined") {
  try {
    window.localStorage.setItem("minimalrouter:wan-speed-estimate", JSON.stringify({ download_mbps: 600, upload_mbps: 400, measured_at: Date.now() }));
  } catch { /* Storage is optional. */ }
}

const startedAt = Date.now();
let dnsHistoryCleared = false;
let riskAlerts: DNSRiskAlert[] = ["phishing", "adult", "gambling"].map((category, index) => ({
  id: index + 1, domain: `${category}-demo.example`, category, severity: category === "phishing" ? "high" : "warning",
  first_seen: Math.floor(startedAt / 1000) - 1800, last_seen: Math.floor(startedAt / 1000) - index * 300,
  lookups: 3 + index * 4, last_address: "192.0.2.42", acknowledged_at: 0, ignored: false,
}));
let riskExceptions: DNSRiskException[] = [];
const riskSources = [["adult", "porn"], ["phishing", "phishing"], ["malware", "malware"], ["fraud", "fraud"], ["gambling", "gambling"]].map(([category, list]) => ({ category, label: category[0].toUpperCase() + category.slice(1), source: "Block List Project", url: `https://blocklistproject.github.io/Lists/alt-version/${list}-nl.txt`, entries: 10000, updated_at: Math.floor(startedAt / 1000), attempted_at: Math.floor(startedAt / 1000), stale: false, updating: false }));

let config = {
  revision: 42,
  updated_at: new Date(startedAt).toISOString(),
  system: { hostname: "minimalrouter", domain: "lan", https_enabled: true, https_port: 8443, management_access: "lan_and_wireguard" },
  wan: { interface: "eth0", enabled: true, username: "demo@example.net", password: "[REDACTED]", mtu: 1492 },
  lan: { interface: "eth1", ip_address: "192.168.1.1", netmask: "255.255.255.0", cidr: "192.168.1.1/24" },
  dhcp: {
    enabled: true,
    dns_enabled: false,
    range_start: "192.168.1.100",
    range_end: "192.168.1.200",
    lease_time: "12h",
    dns_servers: ["1.1.1.1", "9.9.9.9"],
    static_leases: [
      { id: "l1", hostname: "studio-mac", mac: "02:4A:71:2C:90:11", ip_address: "192.168.1.20" },
      { id: "l2", hostname: "office-printer", mac: "02:63:8F:14:B2:27", ip_address: "192.168.1.21" },
      { id: "l3", hostname: "living-room-tv", mac: "02:91:3D:6A:C4:38", ip_address: "192.168.1.42" },
      { id: "l4", hostname: "home-nas", mac: "02:B7:50:2E:81:54", ip_address: "192.168.1.30" },
    ],
  },
  dns: { records: [{ name: "nas.lan", ip: "192.168.1.30" }, { name: "printer.lan", ip: "192.168.1.21" }, { name: "media.lan", ip: "192.168.1.42" }] },
  firewall: {
    default_wan_input_policy: "drop",
    wan_ingress_mode: "wireguard_only",
    stateful_firewall: true,
    port_forwards: [{ id: "p1", name: "NAS web", protocol: "tcp", external_port: 18080, internal_ip: "192.168.1.30", internal_port: 80, enabled: true }],
    custom_rules: [
      { id: "c1", name: "Guest printer access", action: "allow", direction: "forward", protocol: "tcp", src_ip: "192.168.1.0/24", dst_port: 9100, enabled: true },
      { id: "c2", name: "Block legacy discovery", action: "deny", direction: "forward", protocol: "udp", src_ip: "192.168.1.0/24", dst_port: 1900, enabled: true },
    ],
  },
  wireguard: {
    enabled: true,
    interface: "wg0",
    listen_port: 51820,
    address: "10.8.0.1/24",
    peers: [
      { id: "w1", name: "MacBook Pro", public_key: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE=", allowed_ips: ["10.8.0.2/32"], enabled: true },
      { id: "w2", name: "iPhone", public_key: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAI=", allowed_ips: ["10.8.0.3/32"], enabled: true },
      { id: "w3", name: "Travel laptop", public_key: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM=", allowed_ips: ["10.8.0.4/32"], enabled: false },
    ],
  },
  wg_client: { enabled: false, interface: "wg1", address: "", public_key: "", endpoint: "", allowed_ips: [], persistent_keepalive: 25 },
  cloudflare: { ddns_enabled: true, ddns_provider: "noip", ddns_username: "demo", domain: "router.example.com", tunnel_enabled: false },
  squid_proxy: { enabled: false, port: 3128, username: "proxyadmin", restricted_ips: [{ hostname: "studio-mac", ip_address: "192.168.1.20", enabled: true }, { hostname: "home-nas", ip_address: "192.168.1.30", enabled: true }] },
  adguard: {
    enabled: true,
    blocklist_url: "https://example.com/blocklist.txt",
    last_updated: new Date(startedAt - 10_800_000).toISOString(),
    filter_devices: [],
    device_profiles: [
      { id: "k1", name: "Kids tablet", ip_addresses: ["192.168.1.61"], services: ["youtube", "steam"], enabled: true, schedule: { day_windows: { monday: [{ start: "18:00", end: "21:30" }], tuesday: [{ start: "18:00", end: "21:30" }], wednesday: [{ start: "18:00", end: "21:30" }], thursday: [{ start: "18:00", end: "21:30" }], friday: [{ start: "18:00", end: "23:00" }], saturday: [{ start: "09:00", end: "23:00" }], sunday: [{ start: "09:00", end: "21:30" }] } } },
      { id: "k2", name: "Gaming console", ip_addresses: ["192.168.1.64"], services: ["steam", "twitch"], enabled: true, schedule: { day_windows: { monday: [{ start: "17:00", end: "22:00" }], tuesday: [{ start: "17:00", end: "22:00" }], wednesday: [{ start: "17:00", end: "22:00" }], thursday: [{ start: "17:00", end: "22:00" }], friday: [{ start: "17:00", end: "23:59" }], saturday: [{ start: "08:00", end: "23:59" }], sunday: [{ start: "08:00", end: "22:00" }] } } },
    ],
  },
  qos: { enabled: true, algorithm: "cake", download_limit_mbps: 200, upload_limit_mbps: 40 },
  accounting: { enabled: true, retention_months: 13 },
  wifi: { enabled: true, interface: "wlan0", ssid: "MinimalRouter-Home", band: "5ghz", channel: 36, hide_ssid: false },
  trusted_networks: ["192.168.1.0/24"],
};

const leases = [
  { hostname: "studio-mac", ip_address: "192.168.1.20", mac: "02:4A:71:2C:90:11", expires_at: Math.floor(startedAt / 1000) + 38000 },
  { hostname: "office-printer", ip_address: "192.168.1.21", mac: "02:63:8F:14:B2:27", expires_at: Math.floor(startedAt / 1000) + 40100 },
  { hostname: "living-room-tv", ip_address: "192.168.1.42", mac: "02:91:3D:6A:C4:38", expires_at: Math.floor(startedAt / 1000) + 28700 },
  { hostname: "kids-tablet", ip_address: "192.168.1.61", mac: "02:C8:25:73:A0:69", expires_at: Math.floor(startedAt / 1000) + 21400 },
  { hostname: "gaming-console", ip_address: "192.168.1.64", mac: "02:E2:49:16:BD:72", expires_at: Math.floor(startedAt / 1000) + 35600 },
];

const health = {
  state: "warning",
  headline: "1 of 12 checks needs attention.",
  generated_at: new Date(startedAt).toISOString(),
  checks: [
    { id: "wan", label: "WAN", state: "healthy", summary: "PPPoE session is connected" },
    { id: "dns_dhcp", label: "DNS and DHCP", state: "healthy", summary: "Local services are responding" },
    { id: "updates", label: "Updates", state: "healthy", summary: "Firmware verification trust anchor is configured" },
    { id: "backup", label: "Encrypted backup", state: "warning", summary: "Last encrypted backup export was 11 days ago" },
    { id: "firewall", label: "Firewall base policy", state: "healthy", summary: "Demo observation: default-drop base policies; full ruleset equivalence is unverified" },
    { id: "wireguard", label: "WireGuard", state: "healthy", summary: "2 remote devices connected" },
    { id: "gateway", label: "Gateway monitoring", state: "healthy", summary: "Both public probes are reachable" },
    { id: "storage", label: "Storage", state: "healthy", summary: "30% used with 5.2 GB free" },
    { id: "time", label: "Time synchronization", state: "healthy", summary: "Clock synchronized" },
    { id: "config", label: "Configuration", state: "healthy", summary: "Canonical revision 42 verified" },
    { id: "ddns", label: "Dynamic DNS", state: "healthy", summary: "router.example.com is in sync" },
    { id: "qos", label: "QoS", state: "healthy", summary: "CAKE is active on ppp0" },
  ],
};

const audit: { events: AuditEvent[] } = { events: [
  { id: "6", event_type: "auth.login_succeeded", timestamp: new Date(startedAt - 300000).toISOString(), actor: "192.168.1.20", details: { result: "success" } },
  { id: "5", event_type: "config.applied", timestamp: new Date(startedAt - 3600000).toISOString(), actor: "admin", details: { revision: "42" } },
  { id: "2", event_type: "auth.csrf_rejected", timestamp: new Date(startedAt - 172800000).toISOString(), actor: "192.0.2.77", details: { source: "unknown" } },
  { id: "7", event_type: "wireguard.peer_connected", timestamp: new Date(startedAt - 720000).toISOString(), actor: "10.8.0.2", details: { peer: "MacBook Pro" } },
] };

const demoBoot: Boot = {
  id: "demo-latest", started_at: new Date(startedAt - 900_000).toISOString(), completed: true,
  status: "ready", completion_reason: "ready", finished_seconds: 7, updated_at: new Date(startedAt - 893_000).toISOString(),
  expected: ["management", "pppoe", "dns", "internet", "wireguard"],
  readiness: { management_seconds: 1, pppoe_seconds: 4, dns_seconds: 5, internet_seconds: 6, wireguard_seconds: 7 },
  events: [{ offset_seconds: 3, kind: "reconcile", message: "Canonical configuration reconciled" }],
  samples: Array.from({ length: 8 }, (_, offset_seconds) => ({ offset_seconds, cpu_percent: [4, 21, 37, 19, 12, 8, 6, 4][offset_seconds], memory_used_mb: 160 + offset_seconds * 2, memory_total_mb: 512 })),
};

function demoAuditPage(url: URL) {
  const all: AuditEvent[] = audit.events.map(event => ({ ...event, category: event.event_type.startsWith("auth.") ? "security" : event.event_type.startsWith("wireguard.") ? "network" : "configuration" }));
  all.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  const q = (url.searchParams.get("q") ?? "").toLowerCase();
  const category = url.searchParams.get("category");
  const matching = all.filter(event => (!category || category === "all" || event.category === category)
    && (!q || `${event.event_type} ${event.actor} ${Object.entries(event.details ?? {}).flat().join(" ")}`.toLowerCase().includes(q))
    && (!url.searchParams.get("actor") || event.actor === url.searchParams.get("actor"))
    && (!url.searchParams.get("event_type") || event.event_type === url.searchParams.get("event_type"))
    && (!url.searchParams.get("since") || Date.parse(event.timestamp) >= Date.parse(url.searchParams.get("since")!))
    && (!url.searchParams.get("until") || Date.parse(event.timestamp) <= Date.parse(url.searchParams.get("until")!)));
  const offset = Number(url.searchParams.get("cursor") || 0), limit = Number(url.searchParams.get("limit") || 100);
  const events = matching.slice(offset, offset + limit), has_more = offset + limit < matching.length;
  return { events, matching_count: matching.length, retained_count: all.length, retention_limit: 5000, has_more, next_cursor: has_more ? String(offset + limit) : undefined,
    generated_at: new Date().toISOString(), oldest_at: all[all.length - 1]?.timestamp, newest_at: all[0]?.timestamp,
    notice: "Demonstration data. On the appliance, history is bounded and request floods may be suppressed." };
}

let snapshots: Snapshot[] = [
  { id: "s3", kind: "manual", label: "Before firewall changes", created_at: new Date(startedAt - 3_600_000).toISOString(), revision: 42, checksum: "b7f1c3a95d24e08fa1c6d4e2b8093f7a5c1e6d2b4a8f0c3e9d7b5a1f2c4e6d80" },
  { id: "s2", kind: "automatic", label: "", created_at: new Date(startedAt - 86_400_000).toISOString(), revision: 41, checksum: "e3a8d1f60c92b4785ade3c1097f2b6d40e8a5c39b7f1d2e604a8c9b3d5e7f102" },
  { id: "s1", kind: "manual", label: "Stable configuration", created_at: new Date(startedAt - 604_800_000).toISOString(), revision: 38, checksum: "a2e77f3101d64ea909a7f321d3ec5b9014df22c9d12d5540beae4a942f2518cf" },
];

let trafficTick = 0;
let rxBytes = 91_000_000_000;
let txBytes = 12_400_000_000;

function sampleCounters() {
  const downloadMbps = [18.6, 24.3, 31.8, 27.1, 42.7, 36.4, 21.9, 29.6][trafficTick % 8];
  const uploadMbps = [3.8, 5.1, 4.4, 7.2, 6.3, 4.9, 8.1, 5.7][trafficTick % 8];
  rxBytes += Math.round(downloadMbps * 1_000_000 * 5 / 8);
  txBytes += Math.round(uploadMbps * 1_000_000 * 5 / 8);
  trafficTick += 1;
  return { available: true, counter_interface: "ppp0", sampled_at_ms: trafficTick * 5000, rx_bytes: rxBytes, tx_bytes: txBytes };
}

function liveSystem() {
  return {
    status: "Connected",
    version: `v${version}-demo`,
    revision: config.revision,
    update_trust_configured: true,
    recovery_required: false,
    runtime: {
      available: true, wan_connected: true, public_ip: "203.0.113.9", wan_mac: "02:D4:7A:31:8C:10", lan_mac: "02:6B:92:4F:E1:20",
      uptime_seconds: 691200 + Math.floor((Date.now() - startedAt) / 1000), cpu_count: 2, cpu_load_percent: 6 + trafficTick % 4,
      load_average: [0.14, 0.11, 0.09], memory_used_bytes: 151000000, memory_total_bytes: 536870912, app_memory_bytes: 96000000,
      disk_used_bytes: 2400000000, disk_total_bytes: 8000000000,
      storage: { available: true, total_bytes: 8000000000, used_bytes: 2400000000, free_bytes: 5600000000, usage_percent: 30, level: "normal", nonessential_writes_allowed: true, durable_writes_allowed: true },
      time_synchronized: true, conntrack_count: 1284, conntrack_max: 131072, conntrack_usage_percent: 1,
      rx_bytes: rxBytes, tx_bytes: txBytes, wireguard_active_peers: 2, dhcp_leases: leases,
      wireguard_peers: [
        { public_key: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAE=", endpoint: "198.51.100.24:51820", allowed_ips: "10.8.0.2/32", last_handshake_epoch: Math.floor(Date.now() / 1000) - 45, rx_bytes: 48100000, tx_bytes: 129800000, online: true },
        { public_key: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAI=", endpoint: "192.0.2.88:59214", allowed_ips: "10.8.0.3/32", last_handshake_epoch: Math.floor(Date.now() / 1000) - 118, rx_bytes: 17600000, tx_bytes: 62400000, online: true },
      ],
      ddns: { running: true, last_ip: "203.0.113.9", resolved_ip: "203.0.113.9", in_sync: true, last_update_epoch: Math.floor(Date.now() / 1000) - 1800, hostname: "router.example.com" },
    },
  };
}

let gatewaySettings = { enabled: true, targets: ["1.1.1.1", "9.9.9.9"], interval_seconds: 30 };
function gatewaySummary() {
  return { available: true, enabled: gatewaySettings.enabled, state: gatewaySettings.enabled ? "healthy" : "unknown", timestamp: new Date().toISOString(), link: { connected: gatewaySettings.enabled, interface: "ppp0", local_ip: "203.0.113.9", peer_ip: "203.0.113.1" }, latency_ms: 18.4, jitter_ms: 2.1, packet_loss_percent: 0, pppoe_uptime_seconds: 691200, reconnects_1h: 0, reconnects_24h: 1,
    targets: gatewaySettings.targets.map((target,i) => ({ target, reachable:true, packets_sent:4, packets_received:4, latency_ms:18+i, jitter_ms:2, packet_loss_percent:0 })), peer_probe:{target:"203.0.113.1",reachable:true,packets_sent:4,packets_received:4,latency_ms:4,jitter_ms:1,packet_loss_percent:0} };
}
function gatewayHistory(windowName = "1h") {
  const span = ({"1h":1,"24h":24,"7d":168,"30d":720} as Record<string,number>)[windowName] || 1;
  return Array.from({ length: 110 }, (_, index) => ({
    timestamp: new Date(Date.now() - (110 - index) * span * 3600000 / 110).toISOString(), state: index===65 ? "offline" : "healthy",
    latency_ms: 18.2 + Math.sin(index / 9) * 0.42 + Math.sin(index / 2.7) * 0.11,
    jitter_ms: 1.8 + Math.sin(index / 11) * 0.18, packet_loss_percent: index===65 ? 100 : 0,
    pppoe_uptime_seconds: 691200 - (110 - index) * 30,
    rx_bytes: 900000000 + index * 2100000, tx_bytes: 120000000 + index * 310000,
  }));
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}

function download(body: string, type: string) {
  return new Response(body, { status: 200, headers: { "Content-Type": type, "Cache-Control": "no-store" } });
}

function parseBody(init: RequestInit) {
  if (typeof init.body !== "string") return null;
  try { return JSON.parse(init.body) as Record<string, unknown>; } catch { return null; }
}

let dnsSettings = { enabled: true, retention_days: 30 };

// The demo has one fixed /24. Disabled peers still reserve their addresses.
function nextDemoPeerIP() {
  const used = new Set(config.wireguard.peers.flatMap(peer => peer.allowed_ips));
  for (let host = 2; host < 255; host++) {
    const ip = `10.8.0.${host}`;
    if (!used.has(ip + "/32")) return ip;
  }
  return "";
}

function redactDemoSettings(settings: RouterConfig) {
  settings.wan.password = "[REDACTED]";
  settings.squid_proxy.password = "[REDACTED]";
  settings.wifi.passphrase = "[REDACTED]";
  settings.cloudflare.api_token = "[REDACTED]";
  settings.cloudflare.tunnel_token = "[REDACTED]";
  settings.wireguard.private_key = "[REDACTED]";
  settings.wg_client.private_key = "[REDACTED]";
  if (settings.wg_client.preshared_key) settings.wg_client.preshared_key = "[REDACTED]";
  for (const peer of settings.wireguard.peers) if (peer.preshared_key) peer.preshared_key = "[REDACTED]";
}
if (isDemoMode) redactDemoSettings(config as RouterConfig);

export async function demoApiFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
  const url = new URL(raw, window.location.origin);
  const path = url.pathname;
  const method = (init.method ?? "GET").toUpperCase();
  const networkResponse = demoNetworkRequest(url, init, config as RouterConfig, leases);
  if (networkResponse) return networkResponse;

  if (path === "/api/v1/recovery/status") return json({ generated_at: new Date().toISOString(), revision: config.revision, last_backup_export_at: new Date(startedAt - 11 * 86400000).toISOString(), snapshot_count: snapshots.length, retention: { manual: 20, automatic: 20 }, pending: null, operation: null, demo: true });
  const snapshotAction = path.match(/^\/api\/v1\/snapshots\/([^/]+)(?:\/(preview|restore))?$/);
  if (snapshotAction) {
    const snapshot = snapshots.find(item => item.id === decodeURIComponent(snapshotAction[1]));
    if (!snapshot) return json({ error: "Snapshot not found" }, 404);
    if (method === "DELETE") { snapshots = snapshots.filter(item => item.id !== snapshot.id); return json({ success: true }); }
    if (snapshotAction[2] === "preview" && method === "GET") return json({ snapshot_id: snapshot.id, source: "snapshot", base_revision: config.revision, candidate: config, assessment: { can_apply: false, changes: [], blockers: ["This is a demonstration snapshot. Restore is available on a real appliance."], risk: "unknown", requires_confirmation: false, expected_interruption: "No appliance is connected." } });
  }
  if (path.startsWith("/api/v1/backup/") || path.startsWith("/api/v1/import/") || path.startsWith("/api/v1/recovery/operations/") || snapshotAction) return json({ error: "Demo mode cannot encrypt, validate or restore real backups. Connect to your appliance to use this operation." }, 501);
  if (path === "/api/v1/config" && method === "PUT") {
    const next = parseBody(init);
    if (next) {
      config = { ...config, ...next, revision: config.revision + 1, updated_at: new Date().toISOString() } as typeof config;
      redactDemoSettings(config as RouterConfig);
    }
    return json({ state: "Committed", revision: config.revision });
  }
  if (path === "/api/v1/qos/speedtest" && method === "POST") return json({ download_mbps: 221.4, upload_mbps: 46.8, suggested_download_mbps: 199, suggested_upload_mbps: 42 });
  if (path === "/api/v1/snapshots" && method === "POST") {
    snapshots = [{ id: `demo-${Date.now()}`, kind: "manual", label: String(parseBody(init)?.label ?? "").trim(), created_at: new Date().toISOString(), revision: config.revision, checksum: "demo000000000000000000000000000000000000000000000000000000000000" }, ...snapshots];
    snapshots = snapshots.filter((item, index, all) => all.slice(0, index + 1).filter(previous => previous.kind === item.kind).length <= 20);
    return json({ success: true, snapshot: snapshots[0] });
  }
  if (path === "/api/v1/wireguard/client/keys" && method === "POST") return json({ private_key: "DEMO_PRIVATE_KEY_NOT_REAL=", public_key: "DEMO_PUBLIC_KEY_NOT_REAL=" });
  if (path === "/api/v1/wireguard/peers" && method === "POST") {
    const ip = nextDemoPeerIP();
    if (!ip) return json({ error: "No free WireGuard addresses" }, 409);
    const peer = { id: `demo-${config.revision}`, name: String(parseBody(init)?.name ?? "Demo device"), public_key: `DEMO_PUBLIC_${config.revision}`, allowed_ips: [ip + "/32"], enabled: true };
    config.wireguard.enabled = true;
    config.wireguard.peers = [...config.wireguard.peers, peer];
    config.revision += 1;
    return json({ peer, client_config: `# Demo-only WireGuard configuration\n[Interface]\nAddress = ${ip}/32`, qr_code_data: DEMO_QR, tx: { state: "Committed" } });
  }
  const peerConfigurationMatch = path.match(/^\/api\/v1\/wireguard\/peers\/([^/]+)\/configuration$/);
  if (peerConfigurationMatch && method === "POST") {
    const peer = config.wireguard.peers.find((item) => item.id === decodeURIComponent(peerConfigurationMatch[1]));
    if (!peer) return json({ error: "WireGuard peer not found" }, 404);
    peer.public_key = `DEMO_PUBLIC_${config.revision++}`;
    return json({ peer, client_config: `# Demo-only regenerated WireGuard configuration\n[Interface]\nAddress = ${peer.allowed_ips[0]}`, qr_code_data: DEMO_QR, tx: { state: "Committed" } });
  }
  const peerDeleteMatch = path.match(/^\/api\/v1\/wireguard\/peers\/([^/]+)$/);
  if (peerDeleteMatch && method === "DELETE") {
    config.wireguard.peers = config.wireguard.peers.filter((item) => item.id !== decodeURIComponent(peerDeleteMatch[1]));
    config.revision += 1;
    return json({ tx: { state: "Committed" } });
  }
  if (path === "/api/v1/auth/totp/enroll" && method === "POST") return json({ secret: "DEMOONLYSECRET", qr_uri: "otpauth://totp/MinimalRouter:demo?secret=DEMOONLYSECRET&issuer=MinimalRouter" });
  const dnsResponse = demoDNSRequest(url, init, config);
  if (dnsResponse) return dnsResponse;
  if (path === "/api/v1/system/diagnostics" && method === "GET") return download(JSON.stringify({ mode: "public-demo", secrets: "redacted", revision: config.revision }, null, 2), "application/json");
  if (path === "/api/v1/dns-activity/clear" && method === "POST") { riskAlerts = []; dnsHistoryCleared = true; return json({ cleared: true }); }
  const riskAction = path.match(/^\/api\/v1\/dns-activity\/alerts\/(\d+)\/(acknowledge|ignore)$/);
  if (riskAction && method === "POST") {
    const alert = riskAlerts.find(item => item.id === Number(riskAction[1]));
    if (!alert) return json({ error: "Alert not found" }, 404);
    if (riskAction[2] === "acknowledge") alert.acknowledged_at = Math.floor(Date.now() / 1000);
    else if (!alert.ignored) { alert.ignored = true; riskExceptions.push({ id: alert.id, domain: alert.domain, category: alert.category }); }
    return json({ updated: true });
  }
  const riskException = path.match(/^\/api\/v1\/dns-activity\/alerts\/exceptions\/(\d+)$/);
  if (riskException && method === "DELETE") {
    const entry = riskExceptions.find(item => item.id === Number(riskException[1]));
    if (!entry) return json({ error: "Exception not found" }, 404);
    riskExceptions = riskExceptions.filter(item => item.id !== entry.id);
    riskAlerts.forEach(item => { if (item.domain === entry.domain && item.category === entry.category) item.ignored = false; });
    return json({ removed: true });
  }
  if (path === "/api/v1/dns-activity/alerts/refresh" && method === "POST") { riskSources.forEach(source => { source.updated_at = Math.floor(Date.now() / 1000); }); return json({ queued: true }, 202); }
  if (path === "/api/v1/dns-activity/settings" && method === "PUT") {
    const next = parseBody(init);
    if (next) dnsSettings = { enabled: Boolean(next.enabled), retention_days: Number(next.retention_days) || 30 };
    if (!dnsSettings.enabled) { riskAlerts = []; dnsHistoryCleared = true; }
    return json({ available: true, ...dnsSettings });
  }
  if (path === "/api/v1/gateway/probe" && method === "POST") return gatewaySettings.enabled ? json(gatewaySummary()) : json({error:"Enable gateway monitoring before checking."},409);
  if (path === "/api/v1/gateway/diagnose" && method === "POST") return gatewaySettings.enabled ? json({overall:"healthy",cause:"healthy",checks:{pppoe:{ok:true,detail:"PPPoE connected (demo)"},internet:{ok:true,detail:"Both probe targets replied (demo)"},dns:{ok:true,detail:"DNS resolution works (demo)"},https:{ok:true,detail:"HTTPS reachable (demo)"}}}) : json({error:"Enable gateway monitoring before checking."},409);
  if (path === "/api/v1/gateway/settings" && method === "PUT") { const next=parseBody(init); if (next) gatewaySettings={enabled:Boolean(next.enabled),targets:next.targets as string[],interval_seconds:Number(next.interval_seconds)}; return json(gatewaySettings); }
  if (path.startsWith("/api/v1/system/actions/") && method === "POST") return json({success:true,demo:true});
  if (method !== "GET") return json({ state: "Committed", demo: true });

  if (path === "/api/v1/auth/session") return json({ authenticated: true, csrf_token: "public-demo", read_only: false, totp_enabled: false });
  if (path === "/api/v1/setup/status") return json({ is_configured: true });
  if (path === "/api/v1/config") return json(config);
  if (path === "/api/v1/system") {
    const view = url.searchParams.get("view");
    if (view === null) return json(liveSystem());
    return view === "bandwidth" ? json({ runtime: sampleCounters() }) : json({ error: "Unknown system view" }, 400);
  }
  if (path === "/api/v1/health") return json(health);
  if (path === "/api/v1/gateway/summary") return json(gatewaySummary());
  if (path === "/api/v1/gateway/settings") return json(gatewaySettings);
  if (path === "/api/v1/gateway/history") return json({ window: url.searchParams.get("window") ?? "1h", points: gatewayHistory(url.searchParams.get("window") || "1h") });
  if (path === "/api/v1/gateway/recovery") return json({state:gatewaySettings.enabled?"armed":"paused",reason:gatewaySettings.enabled?"Watching the PPPoE link":"Monitoring is disabled",updated_at:new Date().toISOString()});
  if (path === "/api/v1/gateway/events") { const end=new Date(Date.now()-3600000).toISOString(); return json({outage_window_days:7,outages:[{started_at:new Date(Date.now()-3780000).toISOString(),ended_at:end,last_observed_at:new Date(Date.now()-3630000).toISOString(),duration_seconds:180,outcome:"recovered",partial:false,cause:"pppoe_link"},{started_at:new Date(Date.now()-7380000).toISOString(),ended_at:new Date(Date.now()-7140000).toISOString(),last_observed_at:new Date(Date.now()-7170000).toISOString(),duration_seconds:240,outcome:"recovered",partial:false,cause:"internet"}],recovery_history_available:true,recoveries:[{id:"demo-recovery",timestamp:end,event_type:"gateway.auto_recovery_completed",details:{duration_seconds:"8"}}]}); }
  if (path === "/api/v1/gateway/insights") return json({ available: true, window_days: 30, sampled_hours: 192, samples: 23040, up_samples: 23033, uptime_percent: 99.97, outages: 2, public_ip_changes: [] });
  if (path === "/api/v1/snapshots") return json({ snapshots });
  if (path === "/api/v1/transactions/pending") return json({});
  if (path === "/api/v1/audit/events") return json(demoAuditPage(url));
  if (path === "/api/v1/startup/boots") return json({ boots: [{ ...demoBoot, samples: undefined, sample_count: demoBoot.samples!.length, last_sample: demoBoot.samples![demoBoot.samples!.length - 1] }], retained_boots: 5, capture_minutes: 10 });
  if (path === "/api/v1/startup/boots/demo-latest") return json({ boot: demoBoot, status: "ready" });
  if (path === "/api/v1/accounting/insights") {
    const period=url.searchParams.get('period')||'today';const now=new Date();const day=new Date(now);day.setUTCHours(0,0,0,0);
    const days=period==='30d'?30:period==='7d'?7:1;const hourly=days===1;const from=new Date(day.getTime()-(period==='yesterday'?1:days-1)*86400000);const until=period==='yesterday'?day:now;
    if (!config.accounting.enabled) return json({ available: true, enabled: false, period, from, until, points: [], devices: [], rx_bytes: 0, tx_bytes: 0, total_bytes: 0, observed_seconds: 0 });
    const count=hourly?Math.max(1,Math.ceil((until.getTime()-from.getTime())/3600000)):days;
    const points=Array.from({length:count},(_,i)=>{const rx=Math.round((1.2+Math.sin(i*.55)*.4+i%5*.1)*1e9);const tx=Math.round(rx*.19);return {start:new Date(from.getTime()+i*(hourly?3600000:86400000)).toISOString(),rx_bytes:rx,tx_bytes:tx,total_bytes:rx+tx,samples:hourly?12:288,observed_seconds:hourly?3600:86400};});
    const rx=points.reduce((n,p)=>n+p.rx_bytes,0),tx=points.reduce((n,p)=>n+p.tx_bytes,0);const total=rx+tx;
    const shares = [0.48, 0.32, 0.20];
    const devices = demoMonthlyDevices(leases).map(({ hostname, address }, index) => ({
      hostname, address,
      rx_bytes: Math.floor(rx * shares[index]), tx_bytes: Math.floor(tx * shares[index]),
      total_bytes: Math.floor(total * shares[index]),
    }));
    devices[devices.length-1].total_bytes=total-devices.slice(0,-1).reduce((n,d)=>n+d.total_bytes,0);
    return json({available:true,enabled:config.accounting.enabled,period,from:from.toISOString(),until:until.toISOString(),history_started_at:new Date(day.getTime()-31*86400000).toISOString(),collected_at:now.toISOString(),points,devices,rx_bytes:rx,tx_bytes:tx,total_bytes:total,peak_sample_mbps:412,observed_seconds:count*(hourly?3600:86400)});
  }
  if (path === "/api/v1/dns-activity/settings") return json({ available: true, ...dnsSettings });
  if (path === "/api/v1/dns-activity/alerts/summary") return json({ available: true, enabled: dnsSettings.enabled, new_count: dnsSettings.enabled ? riskAlerts.filter(item => !item.acknowledged_at && !item.ignored).length : 0, total: dnsSettings.enabled ? riskAlerts.length : 0, last_checked_at: Math.floor(Date.now() / 1000), dropped_lookups: 0, removed_alerts: 0, sources: riskSources, collection: { state: dnsSettings.enabled ? "active" : "disabled", last_success: new Date().toISOString(), dropped_lookups: 0 } });
  if (path === "/api/v1/dns-activity/alerts/exceptions") return json({ exceptions: riskExceptions });
  if (path === "/api/v1/dns-activity/alerts") {
    const offset = Number(url.searchParams.get("offset") || 0), limit = Number(url.searchParams.get("limit") || 25);
    const alerts = riskAlerts.filter(item => dnsSettings.enabled && (url.searchParams.get("view") === "all" || (!item.acknowledged_at && !item.ignored)) && (!url.searchParams.get("category") || item.category === url.searchParams.get("category")));
    return json({ alerts: alerts.slice(offset, offset + limit), total: alerts.length, offset, limit });
  }
  if (path === "/api/v1/dns-activity/recent") {
    const now = Date.now();
    const names = [["192.168.1.20", "studio-mac", "api.github.com", "github.com"], ["192.168.1.42", "living-room-tv", "rr2---sn-demo.googlevideo.com", "googlevideo.com"], ["192.168.1.64", "gaming-console", "apis.roblox.com", "roblox.com"], ["192.168.1.20", "studio-mac", "fonts.gstatic.com", "gstatic.com"], ["192.168.1.42", "living-room-tv", "www.youtube.com", "youtube.com"]];
    return json({ available: true, enabled: dnsSettings.enabled, entries: dnsSettings.enabled && !dnsHistoryCleared ? Array.from({ length: 20 }, (_, i) => { const [address, hostname, name, site] = names[i % names.length]; return { at: new Date(now - i * 47000).toISOString(), address, hostname, name, site, category: site === "youtube.com" || site === "googlevideo.com" ? "youtube" : site === "roblox.com" ? "roblox" : undefined, count: 1 + (i % 3) }; }).filter(entry => !url.searchParams.get("device") || entry.address === url.searchParams.get("device")) : [] });
  }
  if (path === "/api/v1/dns-activity") {
    const period = url.searchParams.get("period") || "today"; const device = url.searchParams.get("device") || ""; const search = url.searchParams.get("q") || "";
    const now = new Date(); const day = new Date(now); day.setUTCHours(0, 0, 0, 0);
    const days = period === "30d" ? 30 : period === "7d" ? 7 : 1; const hourly = days === 1;
    const from = new Date(day.getTime() - (period === "yesterday" ? 1 : days - 1) * 86400000); const until = period === "yesterday" ? day : now;
    const count = hourly ? Math.max(1, Math.ceil((until.getTime() - from.getTime()) / 3600000)) : days;
    const scale = !dnsSettings.enabled || dnsHistoryCleared ? 0 : device ? ({ "192.168.1.20": .46, "192.168.1.42": .31, "192.168.1.64": .23 }[device] ?? 0) : 1;
    const points = Array.from({ length: count }, (_, i) => ({ start: new Date(from.getTime() + i * (hourly ? 3600000 : 86400000)).toISOString(), lookups: Math.round((hourly ? 420 + Math.sin(i * .5) * 180 : 9800 + (i % 4) * 900) * scale), observed: true }));
    const total = points.reduce((n, p) => n + p.lookups, 0); const last = Math.floor(now.getTime() / 1000) - 60;
    const sites = [["googlevideo.com", "youtube", .18, 2], ["apple.com", "", .12, 3], ["github.com", "", .1, 1], ["roblox.com", "roblox", .08, 1], ["youtube.com", "youtube", .07, 2], ["gstatic.com", "", .06, 3], ["netflix.com", "", .05, 1], ["cloudflare.com", "", .04, 3], ["wikipedia.org", "wiki", .02, 2]]
      .filter(([site]) => !search || String(site).includes(search))
      .map(([site, category, share, devices]) => ({ site, category: category || undefined, lookups: Math.round(total * Number(share)), devices: device ? 1 : devices, first_seen: last - 30000, last_seen: last }));
    const devices = [["studio-mac", "192.168.1.20", .46, 214], ["living-room-tv", "192.168.1.42", .31, 58], ["gaming-console", "192.168.1.64", .23, 41]].filter(([, address]) => scale > 0 && (!device || address === device)).map(([hostname, address, share, siteCount]) => ({ address, hostname, lookups: device ? total : Math.round(total * Number(share)), sites: siteCount, last_seen: last }));
    const flagged = [["192.168.1.42", "living-room-tv", "googlevideo.com", "youtube", 2810], ["192.168.1.42", "living-room-tv", "youtube.com", "youtube", 640], ["192.168.1.64", "gaming-console", "roblox.com", "roblox", 1120]].filter(([address]) => !device || address === device).map(([address, hostname, site, category, lookups]) => ({ address, hostname, site, category, lookups: Math.round(Number(lookups) * days), first_seen: last - 30000, last_seen: last }));
    return json({ available: true, enabled: dnsSettings.enabled, collection: { state: dnsSettings.enabled ? "active" : "disabled", last_success: now.toISOString() }, retention_days: dnsSettings.retention_days, period, from: from.toISOString(), until: until.toISOString(), device: device || undefined, search: search || undefined, history_started_at: scale ? new Date(day.getTime() - 21 * 86400000).toISOString() : null, collected_at: now.toISOString(), total_lookups: total, unitemized_lookups: 0, site_count: scale ? device ? 120 : 412 : 0, points, devices, sites: scale ? sites : [], flagged: scale ? flagged : [] });
  }
  if (path === "/api/v1/firewall/status") {
    return json({demo:true,revision:config.revision,runtime:{available:true,observed_at:new Date().toISOString(),default_deny:true,policies:{input:"drop",forward:"drop",output:"drop"},loaded_revision:config.revision,revision_matches:true,configuration_match:"unverified"},rules:config.firewall.custom_rules.map((rule,i)=>({id:rule.id,name:rule.name,scope:ruleScope(rule),packets:rule.enabled ? 248+i*115 : null,last_increase_observed_at:null})),engine:{apply_in_progress:false,recovery_required:false},pending_transaction:null,warnings:[],limitations:["Demo data, no appliance connected."]});
  }
  if (path === "/api/v1/firewall/explain") {
    return json({revision:config.revision,checked_at:new Date().toISOString(),basis:"demo",verdict:"unknown",reason:"This preview has no connected appliance. On your router, this check evaluates the configured rules, scopes and service restrictions.",source_zone:"demo source",destination_zone:"demo destination",limitations:["No packet was sent. Demo data cannot confirm a firewall decision."]});
  }
  if(path==='/api/v1/firewall/activity') {
    const now=new Date();const points=Array.from({length:48},(_,i)=>({start:new Date(now.getTime()-(47-i)*1800000).toISOString(),allowed:Math.round(22000+Math.sin(i*.4)*9000+i%7*1500),blocked:i%9+1,samples:30}));
    return json({available:true,collected_at:now.toISOString(),points,allowed:points.reduce((n,p)=>n+p.allowed,0),blocked:points.reduce((n,p)=>n+p.blocked,0)});
  }
  if (path === "/api/v1/accounting" && !config.accounting.enabled) return json({ available: true, enabled: false, updated_at: new Date().toISOString(), months: [] });
  if (path === "/api/v1/accounting") {
    const devices = demoMonthlyDevices(leases);
    const updated_at = new Date().toISOString();
    const previous = new Date(updated_at);
    previous.setUTCDate(1);
    previous.setUTCMonth(previous.getUTCMonth() - 1);
    const older = devices.filter(device => device.address !== "192.168.1.64").map(device => ({
      ...device, last_seen_epoch: Math.floor(previous.getTime() / 1000),
      rx_bytes: device.rx_bytes / 2, tx_bytes: device.tx_bytes / 2, total_bytes: device.total_bytes / 2,
    }));
    return json({ available: true, enabled: true, updated_at, months: [{
      month: updated_at.slice(0, 7), total_bytes: devices.reduce((sum, item) => sum + item.total_bytes, 0), devices,
    }, {
      month: previous.toISOString().slice(0, 7), total_bytes: older.reduce((sum, item) => sum + item.total_bytes, 0), devices: older,
    }] });
  }
  if (path === "/api/v1/wireguard/provisioning-preview") {
    const ip = nextDemoPeerIP();
    const port = config.wireguard.listen_port;
    const domain = config.cloudflare.domain;
    return json({ server_key_configured: true, client_ip: ip, server_endpoint: domain ? `${domain}:${port}` : "",
      error: ip ? undefined : "No free WireGuard addresses" }, ip ? 200 : 409);
  }
  return json({});
}
