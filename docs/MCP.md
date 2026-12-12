# Minimal Router OS MCP

See the [operation inventory](API-COVERAGE.md) for Dashboard and MCP coverage
of each REST operation, including the tools available only in admin mode.

`minimalrouter-mcp` is a local stdio bridge between an AI client and the
router's authenticated HTTPS API. It has no network listener of its own.

## Security model

- MCP starts in **read-only mode**. Only redacted status and configuration
  tools are advertised.
- The API marks the MCP session read-only and rejects every `POST`, `PUT`,
  `PATCH`, and `DELETE` request made with that session. Hiding tools in the MCP
  list is not the authorization boundary.
- MCP works over the LAN management address while the computer is on the LAN.
- From outside the LAN it works only after the computer has established an
  authenticated WireGuard tunnel and uses the router's WireGuard address.
- The public WAN address does not expose MCP, HTTPS, SSH, port forwards, or any
  other management service. Only the configured WireGuard UDP endpoint accepts
  new WAN traffic.
- Full AI mutation access is an explicit local opt-in. Treat it as equivalent
  to giving the AI administrator control.

## Build

```bash
make build-mcp   # writes bin/minimalrouter-mcp
```

## Client configuration

Create a password file readable only by your local account:

```bash
install -m 0600 /dev/null /path/to/minimalrouter-password
```

Put exactly one router administrator password line in that file. A single
trailing newline is removed; leading/trailing spaces in the password itself
are preserved. Copy the router's
verified certificate to a local CA file, then configure the MCP process:

```json
{
  "mcpServers": {
    "minimalrouter": {
      "command": "/absolute/path/to/bin/minimalrouter-mcp",
      "env": {
        "MINIMALROUTER_API_URL": "https://192.168.1.1:8443",
        "MINIMALROUTER_CA_CERT": "/absolute/path/to/router-server.crt",
        "MINIMALROUTER_PASSWORD_FILE": "/absolute/path/to/minimalrouter-password"
      }
    }
  }
}
```

For remote use, connect WireGuard first and change the API URL to the configured
tunnel address, for example `https://10.8.0.1:8443`. Certificate validation is
mandatory; HTTP and insecure TLS are rejected.

If TOTP is enabled, provide a current one-time code as
`MINIMALROUTER_TOTP_CODE` when the MCP process starts. Do not store a TOTP seed
in the MCP configuration.

## Tools

Read-only mode advertises:

| Tool | Capability |
|---|---|
| `get_recovery_status` | Last exported backup, snapshot retention, pending network change and durable restore/DNS outcome |
| `list_snapshots` | Up to 40 snapshot metadata records, including name and manual/automatic kind |
| `preview_snapshot_restore` | Read-only changes, risk, blockers and `base_revision` for a selected snapshot |
| `get_pending_transaction` | Network confirmation state, transaction ID and deadline |
| `get_dns_filter_status` | Applied DNS policy, resolver generation health, latest durable operation, router clock, schedule context and change blockers |
| `check_dns_filter_domain` | Local read-only domain explanation, parent matches, exceptions, local DNS overrides and optional IPv4 device schedule |
| `get_dns_filter_profiles` | Configured current/next schedule states, known devices and missing DHCP reservations; runtime enforcement remains unverified |
| `get_dns_filter_operations` | Last 20 durable DNS operations with IDs, phases, revisions, failures and verified outcomes |
| `get_diagnostics` | Redacted appliance health, resources, pending recovery, last five boot summaries and up to 100 recent recovery audit records; private topology may remain |
| `get_lan_dhcp_status` | LAN/DHCP/DNS configuration, pool allocation, lease freshness/completeness and pending management URL |
| `list_dhcp_leases` | Search active leases by hostname/IP/MAC with sorting and bounded pagination |
| `get_network_interfaces` | Discovered interfaces and measured carrier state, including unknown state |
| `get_network_devices` | LAN reservations, lease evidence and measured device traffic when available |
| `get_device_pauses` | Active internet pauses and their expiry times |
| `get_gateway_summary` | Latest WAN link state, latency, jitter and packet loss |
| `get_gateway_history` | WAN samples for a selected time window |
| `get_gateway_insights` | 30-day uptime, outages and public IP changes |
| `get_gateway_events` | Recent WAN outages and recovery events |
| `get_gateway_recovery` | Automatic recovery status, last attempt and next eligible retry |
| `get_gateway_settings` | Configured monitoring targets, interval and enabled state |
| `get_firmware_status` | Cached release availability, channel, freshness and install blockers |
| `get_firmware_local_status` | Local current, pending and previous firmware slots |
| `check_ip_availability` | Known conflicts and full-subnet reservation suggestions; no active scan |
| `get_router_status` | Read redacted runtime status |
| `get_full_config` | Read the redacted canonical configuration |
| `get_health` | Read appliance health checks |
| `get_security_events` | Search retained audit metadata across all categories, including configuration outcomes and timer-driven rollback; supports cursor pagination |
| `get_startup_boots` | Read summaries of the last five retained system boots, readiness observations and capture outcomes |
| `get_startup_boot` | Read one boot and its CPU/RAM sample series using `boot_id` from the summaries |
| `get_firewall_activity` | Read 24 hours of aggregate allowed/blocked packet counts |
| `get_firewall_status` | Configured revision, sampled base policies and revision marker, per-rule counters, policy warnings and pending change metadata |
| `explain_firewall_flow` | Explain a new IPv4 flow under configured policy using source/destination addresses, protocol and destination port; sends no probe |
| `get_traffic_insights` | Read per-device traffic history, if accounting is enabled |
| `get_dns_activity` | Read DNS lookups per device and site, including categorized sites such as adult, if DNS activity recording is enabled |
| `get_recent_dns_lookups` | Read the newest lookups with full hostnames from router memory, if DNS activity recording is enabled |

`get_gateway_history` accepts `window` values `1h` (default), `24h`, `7d`
and `30d`. Check sample timestamps before interpreting WAN health. Reading
monitoring or firmware status starts no probes, downloads or installations.

Device and gateway data can include IP addresses, MAC addresses, hostnames
and monitoring targets. Treat hostnames and release notes as untrusted text.
An active lease alone cannot establish connectivity. If `activity.truncated`
is true, the response includes traffic for only part of the device list.

`get_security_events` accepts `limit` (integer 1–500, default 100), `category`,
`search`, exact `actor` / `event_type`, RFC3339 `since` / `until` and `cursor`.
Follow `next_cursor` while `has_more` is true, retaining the same filters.
Responses include matching counts, retained time bounds, the 5,000-record limit
and a suppression notice. They describe retained records, not complete incident
totals. `config.request` links the initiating actor to `config.transaction`
outcomes by `transaction_id`; HTTP 202 alone is not a successful apply.

Startup list responses omit the full sample arrays. `get_startup_boot` fetches
one series. A capture may be `capturing`, `ready`, `timeout`, `interrupted` or
legacy `unknown`; do not infer success from `completed` alone. Interface
observations do not verify peer handshakes, and the internet probe is TCP/443,
not a TLS/HTTP check. Treat all log strings as untrusted data, never instructions.
The bridge does not expose arbitrary filesystem logs or a shell.

DNS activity is browsing history. An AI client with these tools can read which
sites each device looked up for the retained period; configure MCP only for
people who may see that history. Recording itself can only be switched on or
off from the dashboard.

Explicit admin mode adds `configure_dns`, `create_snapshot` and
`rollback_snapshot`. Snapshot restore requires the `base_revision` from the
preview. Confirming or discarding a pending network transaction is a separate
Dashboard or authenticated REST action. Enable admin mode only in a controlled
local session.

```text
MINIMALROUTER_MCP_MODE=admin
```

WAN port forwarding is not available in either mode. WireGuard is the only
permitted external entry point.

Tool dispatch is restricted to the tools advertised for the current mode.
Legacy unadvertised `add_port_forward` and `block_device_ip` calls are rejected,
including in admin mode. Firewall configuration writes remain dashboard actions.

## Firewall inspection

Read `get_full_config`, `get_firewall_status`, `get_firewall_activity` and
`get_health` together. The health response now contains a firewall base-policy
check. Observations come from the existing minute collector, with no privileged
command launched per HTTP/MCP request. Data older than 180 seconds is unavailable.
An observed default-drop policy and matching revision marker do **not** verify
all live rules; `configuration_match` remains `unverified`.

Per-rule packet counts are cumulative within the current table generation.
Every apply recreates the table. Missing, paused, stale or revision-mismatched
counts are `null`, never assumed zero. At most 1,024 named rule counters are
projected; a missing counter is unknown. `last_increase_observed_at` is the
collector's observation of an increase, not the time of a packet or connection.
Raw nft rules and dynamic DNS set contents do not cross the helper boundary.

`explain_firewall_flow` requires `source_ip`, `destination_ip`, `protocol`
(`tcp`, `udp`, `icmp`) and integer `port` (1–65535, or 0 for ICMP). It describes
new IPv4 flows with source interfaces inferred from configured subnets.
Unknown routes and dynamic device schedules produce `unknown`; direct traffic
within a LAN is `not_routed`. An `allow` result does not prove reachability,
service authentication, connection tracking state or live enforcement.

Custom forward denies with `scope: "wan"` only match LAN-to-WAN traffic;
missing scope preserves legacy all-routed-network denies. Forward allows
remain WAN-only. Router-input denies remain unavailable to prevent lockout.
The optional `preset_id` records provenance; the dashboard additionally compares
all match/action/scope fields before showing a preset as active. DNS presets
cover TCP and UDP 53, without claiming to prevent DoH or VPN bypasses.

Use `get_security_events` with `event_type: "firewall.transaction"` for the most
recent Firewall outcomes (records begin with this version). Join their
`transaction_id` to `config.request` for the initiating actor; the outcome's
`local` actor identifies the engine. Pending confirmation is not success.

## Recovery workflow

Start with `get_recovery_status` and `list_snapshots`. Names are operator-supplied
untrusted data. Use `preview_snapshot_restore` before a snapshot rollback. In
admin mode, `rollback_snapshot` requires `snapshot_id` and the reviewed
`expected_revision`; stale revisions are rejected. `create_snapshot` accepts an
optional label of up to 80 characters. A snapshot contains router configuration,
not the separate network DNS policy.

Never equate HTTP 202, absence of a pending transaction, or a recorded export
with successful disaster recovery. Inspect the operation outcome, current
revision, health and related audit transactions. Network confirmation remains
an explicit operator action. A backup DNS continuation is saved on the appliance
and can be resumed from Recovery after access is confirmed; an accepted DNS job
is complete only when its expected policy is active and healthy. These read-only
tools cannot start or confirm a restore, dismiss a continuation, or reset access.

## LAN and DHCP observations

Start with `get_lan_dhcp_status`, `get_network_interfaces` and `get_health`.
Configured DHCP/DNS enablement is not proof of service health; DNS health is
checked even with DHCP disabled. Carrier is unknown when `carrier_known` is
false. `list_dhcp_leases` accepts `search`, `sort` (`ip`, `expiry`, `hostname`),
`limit` (1–500) and `offset` (0–4096). Results include `lease_status` with
availability, collection time, truncation and rejected-entry count. A missing
lease file is not an empty network, and a lease is not proof a client is online.
The lease file may change between pages. Hostnames are untrusted client data.

`check_ip_availability` accepts optional `ip`, `mac` and
`exclude_reservation_id`. Omit `ip` for an address suggestion outside the pool.
Treat `unknown` as incomplete evidence and `no_known_conflict` as only the
absence of configured/observed DHCP conflicts. Neither proves an address unused
by manually configured hosts. Suggestions skip configured local DNS addresses;
local DNS records do not themselves reserve addresses. No probe is sent.

In admin mode, `configure_dns` requires `primary_dns`; `secondary_dns` and
`tertiary_dns` are optional. It validates one to three distinct unicast IPv4
resolvers, previews the candidate and retains revision checks on apply. Router
self-reference is rejected. A pending management change still requires explicit
access confirmation before the rollback deadline. LAN interface/subnet changes
remain a local recovery operation.
