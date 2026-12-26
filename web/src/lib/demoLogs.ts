import { version } from "../../package.json";
import type { AuditEvent, Boot, BootSample } from "./logs";

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const ADMIN = "192.168.1.20", PHONE = "10.8.0.3";

/** The appliance files its entries by the same rules. */
function categoryOf(type: string, details: Record<string, string>): NonNullable<AuditEvent["category"]> {
  if (/^(auth|access|audit)\./.test(type)) return "security";
  if (/^(recovery|firmware|service)\.|^gateway\.auto_recovery/.test(type) || (type === "config.transaction" && /^(RolledBack|RecoveryRequired)$/.test(details.state))) return "recovery";
  if (/^(dns|device\.|gateway\.|wireguard\.|firewall\.|dhcp\.|wifi\.|qos\.|squid\.)/.test(type)) return "network";
  if (!/^(api\.mutation|config\.request)$/.test(type)) return "configuration";
  const path = (details.path ?? "").replace("/api/v1/", "");
  return /^auth\//.test(path) ? "security" : /^(backup|recovery|import|snapshots|firmware|system\/actions)/.test(path) ? "recovery" : /^(dns|devices|wireguard|firewall|gateway|qos)/.test(path) ? "network" : "configuration";
}

/** Three weeks of an ordinary household, newest first. Only the dates differ from visit to visit. */
export function demoEvents(now: number): AuditEvent[] {
  const events: AuditEvent[] = [];
  const add = (ago: number, event_type: string, actor: string, details: Record<string, string> = {}) =>
    events.push({ id: "", event_type, actor, timestamp: new Date(now - ago).toISOString(), details, category: categoryOf(event_type, details) });
  const request = (ago: number, method: string, path: string, status = 200, actor = ADMIN) => add(ago, "api.mutation", actor, { method, path: `/api/v1/${path}`, status: String(status) });
  let revision = 42;
  const change = (ago: number, state = "Committed", firewall = false) => {
    const details = { transaction_id: `tx-${revision}`, state, phase: state === "RolledBack" ? "timeout_rollback" : "apply",
      reason: state === "RolledBack" ? "confirmation_deadline_expired" : state === "Rejected" ? "configuration_rejected" : "configuration_committed", previous_revision: String(revision - 1), candidate_revision: String(revision) };
    if (firewall) add(ago - 900, "firewall.transaction", "local", details);
    add(ago - 1000, "config.transaction", "local", { ...details, has_error: String(state === "Rejected") });
    add(ago - 1200, "config.request", ADMIN, { transaction_id: details.transaction_id, candidate_revision: details.candidate_revision, method: "PUT", path: "/api/v1/config" });
    request(ago - 1300, "PUT", "config", state === "Rejected" ? 422 : 200);
    if (state === "Committed") revision -= 1;
  };

  add(5 * MINUTE, "auth.login_succeeded", ADMIN, { mode: "administrator" });
  change(HOUR, "Committed", true);
  add(9 * HOUR, "auth.login_succeeded", PHONE, { mode: "read_only" });
  request(26 * HOUR, "POST", "snapshots");
  add(2 * DAY + 3 * HOUR, "auth.csrf_rejected", ADMIN, { method: "PUT", path: "/api/v1/config" });
  for (let i = 0; i < 6; i++) add(2 * DAY + 5 * HOUR + i * 4 * MINUTE, "access.trusted_network_rejected", "10.20.0.7", { method: "GET", path: "/" });
  add(3 * DAY + 2 * HOUR, "auth.login_succeeded", ADMIN, { mode: "administrator" });
  add(3 * DAY + 2 * HOUR + 40_000, "auth.login_failed", ADMIN, { result: "invalid_credentials" });
  change(4 * DAY + HOUR, "RolledBack");
  change(5 * DAY + 2 * HOUR, "Rejected");
  add(6 * DAY + 4 * HOUR, "gateway.auto_recovery_completed", "local", { reason: "pppoe_link_down", duration_seconds: "38" });
  add(8 * DAY, "service.recovery", ADMIN, { action: "dns-dhcp-restart", duration_seconds: "3" });
  add(9 * DAY - 4 * MINUTE, "firmware.update_succeeded", "local", { operation: "op-3", version });
  add(9 * DAY - MINUTE, "firmware.update_staged", "local", { from: "0.5.0", to: version });
  add(9 * DAY, "firmware.update_accepted", ADMIN, { from: "0.5.0", to: version, operation: "op-3" });
  request(11 * DAY, "POST", "backup/export");
  add(12 * DAY, "audit.suppressed", "local", { count: "214", window_start: new Date(now - 12 * DAY - HOUR).toISOString(), window_seconds: "3600" });
  add(12 * DAY + 50 * MINUTE, "audit.throttled", "local", { first_event: "auth.unauthorized", first_actor: "192.168.1.42", window_seconds: "3600" });
  for (let i = 0; i < 3; i++) add(12 * DAY + 51 * MINUTE + i * 20_000, "auth.unauthorized", "192.168.1.42", { method: "GET", path: "/api/v1/system" });

  // The everyday part: a sign-in, a paused console, a reviewed alert, now and then a change.
  for (let day = 0; day < 21; day++) {
    const at = (hour: number) => day * DAY + ((new Date(now).getHours() + new Date(now).getMinutes() / 60 - hour + 24) % 24) * HOUR;
    if (day % 2 === 0) add(at(7.4), "auth.login_succeeded", day % 6 === 0 ? PHONE : ADMIN, { mode: day % 6 === 0 ? "read_only" : "administrator" });
    add(at(20.9), "device.internet_paused", ADMIN, { ip: "192.168.1.64", duration_seconds: "3600" });
    request(at(20.9) - 200, "POST", "devices/pause");
    if (day % 3 !== 1) { add(at(18.2), "dns_risk.alert_reviewed", ADMIN); request(at(18.2) - 100, "POST", `dns-activity/alerts/${200 - day}/acknowledge`); }
    if (day % 4 === 1) change(at(17.1), "Committed", day % 8 === 1);
    if (day % 5 === 2) { add(at(21.5), "auth.login_succeeded", ADMIN, { mode: "administrator" }); request(at(21.7), "PUT", "dns-filter"); request(at(21.6), "POST", "dns-filter/check"); }
    if (day % 7 === 3) { request(at(10.2), "POST", "qos/speedtest"); request(at(10.1), "POST", "gateway/diagnose"); }
  }
  add(21 * DAY + HOUR, "system.setup_completed", "local", { wan_interface: "eth0", lan_interface: "eth1" });
  events.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return events.map((event, i) => ({ ...event, id: `audit-demo-${events.length - i}` }));
}

/** One answer of the log, with the filters and the paging of the appliance. */
export function demoAuditPage(events: AuditEvent[], url: URL) {
  const wanted = (name: string) => url.searchParams.get(name) ?? "", q = wanted("q").toLowerCase(), category = wanted("category");
  const rest = events.filter(event => (!q || `${event.event_type} ${event.actor} ${Object.entries(event.details ?? {}).flat().join(" ")}`.toLowerCase().includes(q))
    && (!wanted("actor") || event.actor === wanted("actor")) && (!wanted("event_type") || event.event_type === wanted("event_type"))
    && (!wanted("since") || Date.parse(event.timestamp) >= Date.parse(wanted("since"))) && (!wanted("until") || Date.parse(event.timestamp) <= Date.parse(wanted("until"))));
  const matching = rest.filter(event => !category || category === "all" || event.category === category);
  const category_counts: Record<string, number> = {};
  for (const event of rest) category_counts[event.category!] = (category_counts[event.category!] ?? 0) + 1;
  const offset = Number(wanted("cursor") || 0), limit = Number(wanted("limit") || 100), has_more = offset + limit < matching.length;
  return { events: matching.slice(offset, offset + limit), matching_count: matching.length, category_counts, retained_count: events.length, retention_limit: 5000, has_more, next_cursor: has_more ? String(offset + limit) : undefined,
    generated_at: new Date().toISOString(), oldest_at: events.at(-1)?.timestamp, newest_at: events[0]?.timestamp, notice: "Demonstration data." };
}

const expected = ["management", "pppoe", "dns", "internet", "wireguard"];

/** Busy while the services start, calm after that. */
function demoSamples(seconds: number, seed: number): BootSample[] {
  return Array.from({ length: seconds + 1 }, (_, offset_seconds) => {
    const wave = Math.abs(Math.sin((offset_seconds + 1) * (seed + 2.3) * 12.9898) * 43758.5453 % 1), rise = 1 - Math.exp(-offset_seconds / 6);
    return { offset_seconds, cpu_percent: Math.round((4 + 62 * Math.exp(-(((offset_seconds - 4) / 4.5) ** 2)) + wave * 9) * 10) / 10,
      // The first reading comes before the memory counters are there.
      memory_used_mb: offset_seconds === 0 ? 0 : Math.round((118 + 74 * rise + wave * 3) * 10) / 10, memory_total_mb: offset_seconds === 0 ? 0 : 512 };
  });
}

/** The last five starts: three ordinary ones, a power cut and an outage at the provider. */
export function demoBoots(now: number): Boot[] {
  const boot = (id: string, ago: number, seconds: number, status: string, readiness: Boot["readiness"], events: Boot["events"], recorded = seconds): Boot => ({
    id, started_at: new Date(now - ago).toISOString(), updated_at: new Date(now - ago + seconds * 1000).toISOString(), completed: true, status, completion_reason: status, finished_seconds: seconds, expected, readiness, events, samples: demoSamples(recorded, ago / DAY) });
  return [
    boot("demo-latest", 8 * DAY, 19, "ready", { management_seconds: 2, pppoe_seconds: 9, dns_seconds: 10, internet_seconds: 12, wireguard_seconds: 19 }, [{ offset_seconds: 4, kind: "reconcile", message: "Canonical configuration reconciled" }]),
    boot("demo-update", 9 * DAY - 3 * MINUTE, 22, "ready", { management_seconds: 2, pppoe_seconds: 11, dns_seconds: 12, internet_seconds: 14, wireguard_seconds: 22 }, [{ offset_seconds: 5, kind: "reconcile", message: "Canonical configuration reconciled" }]),
    boot("demo-outage", 15 * DAY, 600, "timeout", { management_seconds: 3, dns_seconds: 9, wireguard_seconds: 21 }, [{ offset_seconds: 5, kind: "reconcile", message: "Canonical configuration reconciled" }]),
    boot("demo-power", 15 * DAY + 20 * MINUTE, 7, "interrupted", { management_seconds: 2 }, []),
    boot("demo-first", 21 * DAY + HOUR, 24, "ready", { management_seconds: 2, pppoe_seconds: 12, dns_seconds: 13, internet_seconds: 15, wireguard_seconds: 24 }, [{ offset_seconds: 5, kind: "reconcile", message: "Canonical configuration reconciled" }]),
  ];
}
