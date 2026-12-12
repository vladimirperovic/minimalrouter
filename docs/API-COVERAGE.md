# REST and MCP coverage

All 92 registered method and path pairs appear in [OpenAPI](../api/openapi.yaml).
The table omits the common `/api/v1` prefix. Each row counts one operation,
so GET and PUT on the same path count separately. Automatic HEAD handling
and individual fields under `/config` do not add operations.

- The Dashboard column identifies direct requests found in the production
  client source, including URL templates. It excludes demo data, tests
  and alternative views of the same information. There are 87 such operations.
- The [MCP bridge](MCP.md) advertises 35 read tools by default. Admin mode
  retains them and adds three tools. Together they call 39 distinct operations.
  Sign-in is automatic in both modes and is excluded from the tool count.
- An empty tool entry (—) means the bridge offers no direct tool for that
  operation. For instance, the Dashboard uses GET for a DNS filter check,
  and the MCP tool uses the same GET. The alternate POST still exists in REST.

## Operator decisions

`configure_dns` reads the redacted configuration, previews the change and
submits it with the current revision. `rollback_snapshot` restores an existing
snapshot using the revision from `preview_snapshot_restore`. A pending network
change has a different lifecycle. Use the Dashboard or the authenticated
transaction endpoints to confirm or discard it before the deadline.

Readers can see device identifiers, pause status, WAN history, monitoring
targets and local firmware state. DNS risk alerts and raw accounting samples
still have no dedicated MCP reader. Password changes, TOTP, key generation,
service recovery, firmware installation and raw configuration writes remain
outside the bridge.

## Operation inventory

| REST operation | Dashboard | Read tool | Additional admin tool |
|---|---|---|---|
| `GET /accounting` | Yes | — | — |
| `GET /accounting/insights` | Yes | `get_traffic_insights` | — |
| `GET /audit/events` | Yes | `get_security_events` | — |
| `POST /auth/change-password` | Yes | — | — |
| `POST /auth/login` | Yes | — | — |
| `POST /auth/logout` | Yes | — | — |
| `GET /auth/session` | Yes | — | — |
| `POST /auth/totp/disable` | Yes | — | — |
| `POST /auth/totp/enable` | Yes | — | — |
| `POST /auth/totp/enroll` | Yes | — | — |
| `POST /backup/export` | Yes | — | — |
| `POST /backup/import/preview` | Yes | — | — |
| `GET /config` | Yes | `get_full_config` | `configure_dns` |
| `PUT /config` | Yes | — | `configure_dns` |
| `POST /config/preview` | Yes | — | `configure_dns` |
| `POST /devices/pause` | Yes | — | — |
| `GET /devices/pauses` | Yes | `get_device_pauses` | — |
| `POST /devices/resume` | Yes | — | — |
| `GET /dns-activity` | Yes | `get_dns_activity` | — |
| `GET /dns-activity/alerts` | Yes | — | — |
| `POST /dns-activity/alerts/{id}/acknowledge` | Yes | — | — |
| `POST /dns-activity/alerts/{id}/ignore` | Yes | — | — |
| `GET /dns-activity/alerts/exceptions` | Yes | — | — |
| `DELETE /dns-activity/alerts/exceptions/{id}` | Yes | — | — |
| `POST /dns-activity/alerts/refresh` | Yes | — | — |
| `GET /dns-activity/alerts/summary` | Yes | — | — |
| `POST /dns-activity/clear` | Yes | — | — |
| `GET /dns-activity/recent` | Yes | `get_recent_dns_lookups` | — |
| `GET /dns-activity/settings` | Yes | — | — |
| `PUT /dns-activity/settings` | Yes | — | — |
| `GET /dns-filter` | Yes | `get_dns_filter_status` | — |
| `PUT /dns-filter` | Yes | — | — |
| `GET /dns-filter/check` | Yes | `check_dns_filter_domain` | — |
| `POST /dns-filter/check` | — | — | — |
| `GET /dns-filter/operations` | Yes | `get_dns_filter_operations` | — |
| `GET /dns-filter/profiles` | — | `get_dns_filter_profiles` | — |
| `POST /dns-filter/refresh` | Yes | — | — |
| `GET /firewall/activity` | Yes | `get_firewall_activity` | — |
| `GET /firewall/explain` | Yes | `explain_firewall_flow` | — |
| `GET /firewall/status` | Yes | `get_firewall_status` | — |
| `POST /firmware/channel` | Yes | — | — |
| `POST /firmware/check` | Yes | — | — |
| `GET /firmware/local-status` | — | `get_firmware_local_status` | — |
| `GET /firmware/status` | Yes | `get_firmware_status` | — |
| `POST /firmware/update` | Yes | — | — |
| `POST /firmware/upload` | Yes | — | — |
| `POST /firmware/verify` | — | — | — |
| `POST /gateway/diagnose` | Yes | — | — |
| `GET /gateway/events` | Yes | `get_gateway_events` | — |
| `GET /gateway/history` | Yes | `get_gateway_history` | — |
| `GET /gateway/insights` | Yes | `get_gateway_insights` | — |
| `POST /gateway/probe` | Yes | — | — |
| `GET /gateway/recovery` | Yes | `get_gateway_recovery` | — |
| `GET /gateway/settings` | Yes | `get_gateway_settings` | — |
| `PUT /gateway/settings` | Yes | — | — |
| `GET /gateway/summary` | Yes | `get_gateway_summary` | — |
| `GET /health` | Yes | `get_health` | — |
| `POST /import/backup/{id}/apply` | Yes | — | — |
| `POST /import/pfsense/{id}/apply` | Yes | — | — |
| `POST /import/pfsense/preview` | Yes | — | — |
| `GET /network/address-check` | Yes | `check_ip_availability` | — |
| `GET /network/devices` | Yes | `get_network_devices` | — |
| `GET /network/lan` | Yes | `get_lan_dhcp_status` | — |
| `GET /network/leases` | — | `list_dhcp_leases` | — |
| `POST /network/wol` | Yes | — | — |
| `POST /qos/speedtest` | Yes | — | — |
| `POST /recovery/operations/{id}/dismiss` | Yes | — | — |
| `POST /recovery/operations/{id}/dns` | Yes | — | — |
| `POST /recovery/reconcile` | Yes | — | — |
| `GET /recovery/status` | Yes | `get_recovery_status` | — |
| `POST /setup/apply` | Yes | — | — |
| `GET /setup/interfaces` | Yes | — | — |
| `GET /setup/status` | Yes | — | — |
| `GET /snapshots` | Yes | `list_snapshots` | — |
| `POST /snapshots` | Yes | — | `create_snapshot` |
| `DELETE /snapshots/{id}` | Yes | — | — |
| `GET /snapshots/{id}/preview` | Yes | `preview_snapshot_restore` | — |
| `POST /snapshots/{id}/restore` | Yes | — | `rollback_snapshot` |
| `GET /startup/boots` | Yes | `get_startup_boots` | — |
| `GET /startup/boots/{id}` | Yes | `get_startup_boot` | — |
| `GET /system` | Yes | `get_router_status` | — |
| `POST /system/actions/{action}` | Yes | — | — |
| `GET /system/diagnostics` | Yes | `get_diagnostics` | — |
| `GET /system/interfaces` | Yes | `get_network_interfaces` | — |
| `POST /transactions/{id}/confirm` | Yes | — | — |
| `POST /transactions/{id}/rollback` | Yes | — | — |
| `GET /transactions/pending` | Yes | `get_pending_transaction` | — |
| `POST /wireguard/client/keys` | Yes | — | — |
| `POST /wireguard/peers` | Yes | — | — |
| `DELETE /wireguard/peers/{id}` | Yes | — | — |
| `POST /wireguard/peers/{id}/configuration` | Yes | — | — |
| `GET /wireguard/provisioning-preview` | Yes | — | — |

## Checks

The API inventory test compares registered operations, OpenAPI and this table.
The [MCP integration test](../rust/tests/mcp_e2e.rs) launches the bridge over
stdio against the Rust HTTPS API with SQLite, synthetic credentials and test
helpers. It checks the advertised names, methods, paths, read-only restrictions,
DNS changes and snapshot restore, including rejection of a stale revision.
A missing boot capture or unavailable host interface discovery is an explicit
error case. These checks do not establish real appliance readiness.
