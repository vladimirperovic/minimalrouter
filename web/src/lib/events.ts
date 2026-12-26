import { count, words } from "../horizon/format";
import type { Tone } from "../horizon/ui";
import type { AuditEvent } from "./logs";

// What the router writes into its log, in words. The router's own name of an
// event stays visible on Logs, because the exact filter works with that one.

/** Requests by their route. The first match counts. */
const requests: Array<[RegExp, string]> = [
  [/^\S+ auth\/logout$/, "Sign-out"],
  [/^\S+ auth\/change-password$/, "Password change"],
  [/^\S+ auth\/totp\/enroll$/, "Two-factor sign-in, new secret"],
  [/^\S+ auth\/totp\/enable$/, "Two-factor sign-in, turned on"],
  [/^\S+ auth\/totp\/disable$/, "Two-factor sign-in, turned off"],
  [/^\S+ backup\/export$/, "Encrypted backup"],
  [/^\S+ backup\/import\/preview$/, "Check of a backup file"],
  [/^\S+ import\/backup\/.+\/apply$/, "Restore from a backup"],
  [/^\S+ import\/pfsense\/preview$/, "Check of a pfSense file"],
  [/^\S+ import\/pfsense\/.+\/apply$/, "Settings taken over from pfSense"],
  [/^\S+ recovery\/operations\/.+\/dns$/, "DNS protection after a restore"],
  [/^\S+ recovery\/operations\/.+\/dismiss$/, "Restore closed without its DNS protection"],
  [/^\S+ recovery\/reconcile$/, "Services put back in line with the settings"],
  [/^\S+ snapshots\/.+\/restore$/, "Restore from a snapshot"],
  [/^DELETE snapshots\//, "Snapshot deleted"],
  [/^\S+ snapshots$/, "Snapshot"],
  [/^\S+ firmware\/check$/, "Check for a new version"],
  [/^\S+ firmware\/channel$/, "Update channel"],
  [/^\S+ firmware\/update$/, "Software update"],
  [/^\S+ firmware\/upload$/, "Software update from a file"],
  [/^\S+ firmware\/verify$/, "Check of an update file"],
  [/^\S+ system\/actions\//, "Service action"],
  [/^\S+ config\/preview$/, "Review of a settings change"],
  [/^\S+ config$/, "Settings change"],
  [/^\S+ transactions\/.+\/confirm$/, "Access confirmed after a change"],
  [/^\S+ transactions\/.+\/rollback$/, "Change taken back by hand"],
  [/^\S+ devices\/pause$/, "Internet pause for a device"],
  [/^\S+ devices\/resume$/, "End of an Internet pause"],
  [/^\S+ dns-activity\/alerts\/exceptions\//, "Alerts for a name turned on again"],
  [/^\S+ dns-activity\/alerts\/refresh$/, "Update of the alert lists"],
  [/^\S+ dns-activity\/alerts\/.+\/acknowledge$/, "DNS alert reviewed"],
  [/^\S+ dns-activity\/alerts\/.+\/ignore$/, "Name ignored in DNS alerts"],
  [/^\S+ dns-activity\/clear$/, "DNS history deleted"],
  [/^\S+ dns-activity\/settings$/, "DNS recording"],
  [/^\S+ dns-filter\/check$/, "Domain check"],
  [/^\S+ dns-filter\/refresh$/, "Update of the DNS Filter lists"],
  [/^\S+ dns-filter$/, "DNS Filter change"],
  [/^\S+ gateway\/diagnose$/, "Internet diagnosis"],
  [/^\S+ gateway\/probe$/, "Internet check"],
  [/^\S+ gateway\/settings$/, "Internet monitoring"],
  [/^\S+ network\/wol$/, "Wake-up call to a device"],
  [/^\S+ qos\/speedtest$/, "Speed test"],
  [/^\S+ wireguard\/client\/keys$/, "New keys for the outbound tunnel"],
  [/^\S+ wireguard\/peers\/.+\/configuration$/, "New configuration for a remote device"],
  [/^DELETE wireguard\/peers\//, "Remote device deleted"],
  [/^\S+ wireguard\/peers$/, "New remote device"],
];

const names: Record<string, string> = {
  "auth.login_succeeded": "Signed in",
  "auth.login_failed": "Sign-in failed",
  "auth.login_rate_limited": "Too many sign-in attempts",
  "auth.reauthentication_failed": "Wrong password for a protected action",
  "auth.reauthentication_rate_limited": "Too many wrong passwords for protected actions",
  "auth.unauthorized": "Request without a valid session",
  "auth.csrf_rejected": "Request without the token of its session",
  "auth.origin_rejected": "Request from another website",
  "auth.cross_site_rejected": "Request from another website",
  "auth.read_only_rejected": "Change refused in a read-only session",
  "access.trusted_network_rejected": "Address outside the trusted networks",
  "audit.throttled": "Repeated entries are being left out",
  "audit.suppressed": "Repeated entries were left out",
  "config.lockout_prevented": "Change refused, it would have locked you out",
  "system.setup_completed": "Set-up finished",
  "system.setup_session_failed": "Set-up finished, sign-in needed",
  "device.internet_paused": "Internet paused for a device",
  "device.internet_resumed": "Internet resumed for a device",
  "dns_activity.history_cleared": "DNS history deleted",
  "dns_activity.settings_changed": "DNS recording changed",
  "dns_risk.alert_reviewed": "DNS alert reviewed",
  "dns_risk.exception_added": "Name ignored in DNS alerts",
  "dns_risk.exception_removed": "Alerts for a name turned on again",
  "dns_risk.sources_refresh_requested": "Update of the alert lists",
  "firmware.activation_start_failed": "New version could not be started",
  "firmware.channel_changed": "Update channel changed",
  "firmware.update_accepted": "Software update started",
  "firmware.update_failed": "Software update failed",
  "firmware.update_rolled_back": "Software update undone, previous version back",
  "firmware.update_staged": "New version prepared",
  "firmware.update_succeeded": "Software updated",
  "gateway.auto_recovery_completed": "Internet line reconnected on its own",
  "gateway.auto_recovery_failed": "Internet line could not reconnect on its own",
  "recovery.dns_requested": "DNS protection after a restore",
  "service.recovery": "Service action done",
  "service.recovery_failed": "Service action failed",
};

const outcomes: Record<string, [name: string, tone: Tone]> = {
  Committed: ["applied", "good"],
  AwaitingConfirmation: ["applied for now, waits for confirmation", "neutral"],
  Rejected: ["refused", "warning"],
  RolledBack: ["taken back, the previous settings are active", "warning"],
  RecoveryRequired: ["not verified, recovery needed", "bad"],
};

const failures: Record<string, string> = {
  invalid_credentials: "Wrong password",
  invalid_totp: "Right password, wrong two-factor code",
  totp_attempts_exhausted: "Too many wrong two-factor codes",
  credentials_changed: "The password was being changed at that moment",
  authentication_store_unavailable: "The stored password could not be read",
};

const bad = /(_failed|_rate_limited)$/, refused = /_rejected$|^auth\.unauthorized$|^config\.lockout_prevented$|^firmware\.update_rolled_back$/;

export type EventText = { name: string; note: string; tone: Tone };

/** What happened, one line of context and how serious it is. An unknown event keeps the router's own words. */
export function eventText({ event_type: type, details }: Pick<AuditEvent, "event_type" | "details">): EventText {
  const is = details ?? {}, route = `${is.method ?? ""} ${(is.path ?? "").replace(/^\/api\/v1\//, "")}`;
  if (type === "config.transaction" || type === "firewall.transaction") {
    const [name, tone] = outcomes[is.state] ?? [words(is.state || "recorded").toLowerCase(), "neutral"];
    const revision = is.candidate_revision && `Revision ${is.candidate_revision}`;
    return { tone, name: `${type === "firewall.transaction" ? "Firewall change" : "Settings"} ${name}`,
      note: is.reason === "confirmation_deadline_expired" ? "Access was not confirmed in time" : is.state === "Committed" && revision ? revision : revision ? `${revision}, before that ${is.previous_revision || "unknown"}` : "" };
  }
  if (type === "api.mutation" || type === "config.request") {
    const status = Number(is.status), known = requests.find(([pattern]) => pattern.test(route))?.[1];
    const name = known ?? "Change through the dashboard", where = known ? "" : route.trim();
    if (type === "config.request") return { tone: "neutral", name: `${name}, sent`, note: [is.candidate_revision && `Revision ${is.candidate_revision}`, where].filter(Boolean).join(", ") };
    return status >= 400 ? { tone: status >= 500 ? "bad" : "warning", name: `${name}, not accepted`, note: [where, `Answer ${status}`].filter(Boolean).join(", ") }
      : { tone: "neutral", name, note: where || "Done" };
  }
  const name = names[type] ?? words(type.replace(/\./g, " ")), tone: Tone = bad.test(type) ? "bad" : refused.test(type) ? "warning" : /_succeeded$|_completed$/.test(type) ? "good" : "neutral";
  return { name, tone, note: noteOf(type, is, route) };
}

function noteOf(type: string, is: Record<string, string>, route: string): string {
  const seconds = Number(is.duration_seconds), lasting = seconds >= 60 ? count(Math.round(seconds / 60), "minute") : count(seconds || 0, "second");
  if (type === "auth.login_succeeded") return is.mode === "read_only" ? "Read-only session" : is.mode === "administrator" ? "Administrator" : "";
  if (type === "auth.login_failed") return failures[is.result] ?? "";
  if (type === "audit.suppressed") return `${count(Number(is.count) || 0, "entry", "entries")} of the same kind from the same address`;
  if (type === "audit.throttled") return is.first_event ? `${eventText({ event_type: is.first_event, details: null }).name}, from ${is.first_actor}` : "";
  if (type.startsWith("device.internet_")) return [is.ip, seconds > 0 && `for ${lasting}`].filter(Boolean).join(" ");
  if (type.startsWith("service.recovery")) return [is.action && words(is.action.replaceAll("-", "_")), seconds > 0 && `took ${lasting}`].filter(Boolean).join(", ");
  if (type.startsWith("gateway.auto_recovery")) return seconds > 0 ? `The line was down, reconnecting took ${lasting}` : "The line was down";
  if (type === "dns_activity.settings_changed") return is.enabled === "false" ? "Turned off, the history was deleted" : is.retention_days ? `On, kept for ${count(Number(is.retention_days), "day")}` : "";
  if (type === "firmware.channel_changed") return words(is.channel ?? "");
  if (type === "firmware.update_accepted") return is.from && is.to ? `${is.from} to ${is.to}${is.source === "upload" ? ", from a file" : ""}` : "";
  if (type === "firmware.update_staged") return is.from && is.to ? `${is.from} to ${is.to}` : "";
  if (is.version) return `Version ${is.version}`;
  if (route.trim()) return `Asked for ${route.trim()}`;
  if (is.reason) return words(is.reason);
  return Object.entries(is).filter(([key, value]) => value && !/(^|_)id$|^operation$/.test(key)).map(([key, value]) => `${words(key)}: ${value}`).join(", ");
}

/** Where a request came from. The router itself appears as "local". */
export const eventActor = (actor: string): string => actor === "local" ? "This router" : actor;
