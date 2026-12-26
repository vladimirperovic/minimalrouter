import type { DDNSRuntime } from "./lib/ddnsStatus";
export type Snapshot = { id: string; revision: number; created_at: string; checksum: string; kind?: "manual" | "automatic"; label?: string };

// Older backends omit the capability flag; omission is unknown, never a key-presence signal.
export type WireGuardProvisioningPreview = {
  client_ip?: string;
  server_endpoint?: string;
  server_key_configured?: boolean;
  error?: string;
};

export type WireGuardPeer = {
  id: string;
  name: string;
  public_key: string;
  preshared_key?: string;
  allowed_ips: string[];
  endpoint?: string;
  enabled: boolean;
};

export type PortForwardRule = {
  id: string;
  name: string;
  protocol: string;
  external_port: number;
  internal_ip: string;
  internal_port: number;
  enabled: boolean;
};

/** A separate network on its own port. Only `allow_from` may reach the one service in it. */
export type ExtraNetwork = {
  id: string;
  name: string;
  interface: string;
  cidr: string;
  router_address?: string;
  dst_ip: string;
  dst_port: number;
  protocol?: string;
  allow_from: string[];
  enabled: boolean;
};

export type RouterConfig = {
  revision: number;
  updated_at: string;
  system: {
    hostname: string;
    domain: string;
    https_enabled: boolean;
    https_port: number;
    management_access: string;
  };
  wan: {
    interface: string;
    enabled: boolean;
    username: string;
    password?: string;
    mtu: number;
  };
  lan: { interface: string; ip_address: string; netmask: string; cidr: string };
  dhcp: {
    enabled: boolean;
    dns_enabled: boolean;
    range_start: string;
    range_end: string;
    lease_time: string;
    dns_servers: string[];
    static_leases: Array<{ id: string; hostname: string; mac: string; ip_address: string }>;
  };
  dns: { records: Array<{ name: string; ip: string }> };
  firewall: {
    default_wan_input_policy: string;
    wan_ingress_mode: string;
    stateful_firewall: boolean;
    port_forwards: PortForwardRule[];
    custom_rules: Array<{
      id: string;
      name: string;
      action: string;
      direction: string;
      protocol: string;
      src_ip?: string;
      dst_port?: number;
      enabled: boolean;
      scope?: "wan" | "all";
      preset_id?: string;
    }>;
    extra_lans?: ExtraNetwork[];
    /** "listed" once the rules were put in order: the first one that matches decides. */
    rule_order?: "listed" | "";
  };
  wireguard: {
    enabled: boolean;
    interface: string;
    private_key?: string;
    listen_port: number;
    address: string;
    peers: WireGuardPeer[];
  };
  wg_client: {
    enabled: boolean;
    interface: string;
    private_key?: string;
    address: string;
    public_key: string;
    preshared_key?: string;
    endpoint: string;
    allowed_ips: string[];
    persistent_keepalive: number;
  };
  cloudflare: {
    ddns_enabled: boolean;
    ddns_provider?: "noip" | "cloudflare" | string;
    ddns_username?: string;
    api_token?: string;
    zone_id?: string;
    zone_name?: string;
    domain: string;
    tunnel_enabled: boolean;
    tunnel_hostname?: string;
    tunnel_token?: string;
  };
  squid_proxy: {
    enabled: boolean;
    port: number;
    username: string;
    password?: string;
    restricted_ips: Array<{ hostname: string; ip_address: string; enabled: boolean }>;
  };
  adguard: {
    enabled: boolean;
    blocklist_url: string;
    last_updated: string;
    filter_devices?: unknown[];
    device_profiles: unknown[];
    exempt_devices?: Array<{ ip_address: string; hostname: string }>;
  };
  qos: { enabled: boolean; algorithm: string; download_limit_mbps: number; upload_limit_mbps: number };
  accounting?: { enabled: boolean; retention_months: number };
  wifi: {
    enabled: boolean;
    interface: string;
    ssid: string;
    passphrase?: string;
    band: string;
    channel: number;
    hide_ssid: boolean;
  };
  trusted_networks: string[];
};

export type PendingTransaction = {
  management_url?: string;
  remaining_ms?: number | null;
  rollback_available?: boolean;
  config?: RouterConfig;
  pending?: boolean;
  id: string;
  state: string;
  confirmation_deadline?: string | null;
  management_access?: string;
  error?: string;
};

export type StorageStatus = {
  available: boolean;
  total_bytes: number;
  used_bytes: number;
  free_bytes: number;
  usage_percent: number;
  level: "unknown" | "normal" | "warning" | "critical";
  nonessential_writes_allowed: boolean;
  durable_writes_allowed: boolean;
};

export type SystemStatus = {
  status?: string;
  version?: string;
  wan_iface?: string;
  lan_ip?: string;
  revision?: number;
  update_trust_configured?: boolean;
  apply_in_progress?: boolean;
  recovery_required?: boolean;
  recovery_reason?: string;
  transaction_id?: string;
  transaction_state?: string;
  runtime?: {
    available?: boolean;
    os?: string;
    architecture?: string;
    wan_connected?: boolean;
    wan_mac?: string;
    lan_mac?: string;
    public_ip?: string;
    uptime_seconds?: number;
    cpu_count?: number;
    cpu_load_percent?: number;
    load_average?: number[];
    memory_used_bytes?: number;
    memory_total_bytes?: number;
    app_memory_bytes?: number;
    counter_interface?: string;
    sampled_at_ms?: number;
    rx_bytes?: number;
    tx_bytes?: number;
    disk_used_bytes?: number;
    disk_total_bytes?: number;
    storage?: StorageStatus;
    time_synchronized?: boolean;
    conntrack_count?: number;
    conntrack_max?: number;
    conntrack_usage_percent?: number;
    qos?: {
      available: boolean;
      devices: Array<{ interface: string; kind: string; root: boolean; parent?: string }>;
    };
    dhcp_leases?: Array<{ expires_at: number; mac: string; ip_address: string; hostname?: string }>;
    dhcp_lease_status?: { available: boolean; collected_at: string; truncated: boolean; rejected_entries: number; error?: string };
    wireguard_active_peers?: number;
    wireguard_peers?: Array<{
      public_key: string;
      endpoint?: string;
      allowed_ips?: string;
      last_handshake_epoch?: number;
      rx_bytes?: number;
      tx_bytes?: number;
      online: boolean;
    }>;
    wireguard_client?: {
      endpoint?: string;
      last_handshake_epoch?: number;
      rx_bytes?: number;
      tx_bytes?: number;
      online: boolean;
    };
    ddns?: DDNSRuntime;
  };
};

export type GatewaySettings = {
  enabled: boolean;
  targets: string[];
  interval_seconds: number;
};

export type GatewayTargetResult = {
  target: string;
  reachable: boolean;
  packets_sent: number;
  packets_received: number;
  packet_loss_percent: number;
  latency_ms?: number;
  jitter_ms?: number;
  error?: string;
};

export type GatewaySummary = {
  available: boolean;
  enabled: boolean;
  state: "unknown" | "healthy" | "degraded" | "offline" | "flapping";
  timestamp?: string;
  link: {
    connected: boolean;
    interface: string;
    local_ip?: string;
    peer_ip?: string;
  };
  targets?: GatewayTargetResult[];
  peer_probe?: GatewayTargetResult;
  latency_ms?: number;
  jitter_ms?: number;
  packet_loss_percent: number;
  pppoe_uptime_seconds: number;
  reconnects_1h: number;
  reconnects_24h: number;
};

export type GatewayHistoryWindow = "1h" | "24h" | "7d" | "30d";

export type DeviceUsage = {
  address: string;
  hostname?: string;
  mac?: string;
  rx_bytes: number;
  tx_bytes: number;
  total_bytes: number;
  last_seen_epoch?: number;
};

export type MonthUsage = {
  month: string;
  total_bytes: number;
  devices: DeviceUsage[];
};

export type AccountingSnapshot = {
  available: boolean;
  enabled: boolean;
  months: MonthUsage[];
  updated_at: string;
};

export type GatewayHistoryPoint = {
  timestamp: string;
  state: GatewaySummary["state"];
  latency_ms?: number;
  jitter_ms?: number;
  packet_loss_percent: number;
  pppoe_uptime_seconds: number;
};

export type ApplianceHealthState = "healthy" | "warning" | "degraded" | "recovery_required" | "unknown";

export type ApplianceHealthCheck = {
  id: string;
  label: string;
  state: ApplianceHealthState;
  summary: string;
};

export type ApplianceHealth = {
  state: ApplianceHealthState;
  headline: string;
  checks: ApplianceHealthCheck[];
  generated_at: string;
};

export type FirewallCustomRule = {
  id: string;
  name: string;
  action: string;
  direction: string;
  protocol: string;
  src_ip?: string;
  dst_port?: number;
  enabled: boolean;
  scope?: "all" | "wan";
  preset_id?: string;
};

export type StaticLease = { id: string; hostname: string; mac: string; ip_address: string };

export type TrafficInsights = {
  available: boolean; enabled: boolean; period: string; from: string; until: string;
  history_started_at: string | null; collected_at: string | null;
  points: Array<{ start: string; rx_bytes: number; tx_bytes: number; total_bytes: number; samples: number; observed_seconds: number }>;
  devices: DeviceUsage[]; rx_bytes: number; tx_bytes: number; total_bytes: number;
  peak_sample_mbps: number | null; observed_seconds: number;
};

export type DNSActivity = {
	collection?: DNSCollectionStatus;
  available: boolean; enabled: boolean; retention_days: number; period: string; from: string; until: string;
  device?: string; search?: string;
  history_started_at: string | null; collected_at: string | null;
  total_lookups: number; unitemized_lookups: number; site_count: number;
  points: Array<{ start: string; lookups: number; observed: boolean }>;
  devices: Array<{ address: string; hostname?: string; mac?: string; lookups: number; sites: number; last_seen: number }>;
  sites: Array<{ site: string; category?: string; lookups: number; devices: number; first_seen: number; last_seen: number }>;
  flagged: Array<{ address: string; hostname?: string; site: string; category?: string; lookups: number; first_seen: number; last_seen: number }>;
};

export type DNSRecentLookups = {
  available: boolean; enabled: boolean;
  entries: Array<{ at: string; address: string; hostname?: string; name: string; site: string; category?: string; count: number }>;
};

export type DNSCollectionStatus = { state: string; last_success: string | null; error?: string; dropped_lookups?: number };
export type DNSRiskSource = { category: string; label: string; source: string; url: string; entries: number; updated_at: number; attempted_at: number; stale: boolean; updating: boolean; error?: string };
export type DNSRiskSummary = {
  available: boolean; enabled: boolean; new_count: number; total: number; last_checked_at: number;
  dropped_lookups: number; removed_alerts: number; error?: string; sources: DNSRiskSource[]; collection: DNSCollectionStatus;
};
export type DNSRiskAlert = { id: number; domain: string; category: string; severity: string; first_seen: number; last_seen: number; lookups: number; last_address: string; acknowledged_at: number; ignored: boolean };
export type DNSRiskPage = { alerts: DNSRiskAlert[]; total: number; offset: number; limit: number };
export type DNSRiskException = { id: number; domain: string; category: string };
export type DNSFilterPolicy = {
  revision: number;
  categories: Record<string, boolean>;
  exceptions: { domain: string; reason?: string }[];
};
