import type { StorageStatus } from "../api-types";

export type AuditCategory = "all" | "security" | "configuration" | "network" | "recovery";
export const AUDIT_CATEGORIES: AuditCategory[] = ["all", "security", "configuration", "network", "recovery"];
export type AuditEvent = { id: string; event_type: string; actor: string; timestamp: string; category?: Exclude<AuditCategory, "all">; details?: Record<string, string> | null };
export type AuditFilters = { category: AuditCategory; q: string; actor: string; event_type: string; since: string; until: string };
export const EMPTY_AUDIT_FILTERS: AuditFilters = { category: "all", q: "", actor: "", event_type: "", since: "", until: "" };
export type AuditPage = {
  events: AuditEvent[]; matching_count?: number; category_counts?: Partial<Record<AuditCategory, number>>;
  retained_count?: number; retention_limit?: number; has_more?: boolean; next_cursor?: string;
  oldest_at?: string; newest_at?: string; generated_at?: string; notice?: string;
};

export function auditQuery(filters: AuditFilters, cursor: string, limit = 50) {
  const query = new URLSearchParams({ limit: String(limit) });
  for (const [key, value] of Object.entries(filters)) {
    if (!value.trim() || (key === "category" && value === "all")) continue;
    const date = key === "since" || key === "until" ? new Date(value) : null;
    query.set(key, date && !Number.isNaN(date.getTime()) ? date.toISOString() : value.trim());
  }
  if (cursor) query.set("cursor", cursor);
  return query.toString();
}

/** Everything the router wrote next to an event. */
export const auditDetails = (details?: Record<string, string> | null) => Object.entries(details ?? {}).filter(([, value]) => value !== "");

export type BootSample = { offset_seconds: number; cpu_percent: number; memory_used_mb: number; memory_total_mb: number };
export type Boot = {
  id: string; started_at: string; completed: boolean; status?: string; completion_reason?: string;
  finished_seconds?: number; updated_at?: string; expected?: string[];
  readiness?: Partial<Record<"management_seconds" | "pppoe_seconds" | "dns_seconds" | "internet_seconds" | "wireguard_seconds", number>>;
  events?: { offset_seconds: number; kind: string; message: string }[] | null;
  samples?: BootSample[] | null; sample_count?: number; last_sample?: BootSample;
};

/** The starts as they go into a saved copy of the log. */
export type StartupDiagnostics = {
  summaries: Boot[]; selected_boot: Boot | null; selected_boot_id: string | null; samples_state: "none" | "loading" | "ready" | "unavailable";
  storage_now: StorageStatus | null; collected_at: string | null; errors: string[];
};

export function bootStatus(boot: Boot) {
  const status = boot.status ?? boot.completion_reason;
  if (["ready", "timeout", "interrupted", "capturing"].includes(status ?? "")) return status!;
  return boot.completed ? "unknown" : "capturing";
}

const milestones = [
  { key: "management_seconds", kind: "management", label: "Dashboard", done: "Accepts connections", waiting: "Applying the settings" },
  { key: "pppoe_seconds", kind: "pppoe", label: "Internet line", done: "The PPPoE connection is there", waiting: "Connecting to the provider" },
  { key: "dns_seconds", kind: "dns", label: "DNS", done: "A name was looked up", waiting: "Waiting for the resolver" },
  { key: "internet_seconds", kind: "internet", label: "Internet", done: "A server answered on port 443", waiting: "Trying to reach a server" },
  { key: "wireguard_seconds", kind: "wireguard", label: "WireGuard", done: "The tunnel is open, no device was checked", waiting: "Waiting for the tunnel" },
] as const;

const notes: Record<string, [label: string, detail: string]> = {
  "Canonical configuration reconciled": ["Settings", "The stored settings are in force"],
  "Management process started": ["Router service", "Started"],
  "Management process restarted": ["Router service", "Started once more"],
  "No uplink configured at boot; DNS and Internet milestones do not apply": ["Internet line", "None is set up, so DNS and Internet were not awaited"],
};

export type StartRow = { label: string; detail: string; seconds?: number; state: "done" | "active" | "waiting" };

/** What a start reached and when, in that order. What was expected but never came stands at the end. */
export function startRows(boot: Boot, expected: readonly string[] = boot.expected ?? [], withNotes = false): StartRow[] {
  const capturing = bootStatus(boot) === "capturing";
  const rows: StartRow[] = [{ label: "System", detail: "The router started", seconds: 0, state: "done" }];
  if (withNotes) for (const { offset_seconds: seconds, kind, message } of boot.events ?? []) rows.push({ label: notes[message]?.[0] ?? kind, detail: notes[message]?.[1] ?? message, seconds, state: "done" });
  for (const { key, label, done } of milestones) { const seconds = boot.readiness?.[key]; if (seconds !== undefined) rows.push({ label, detail: done, seconds, state: "done" }); }
  rows.sort((a, b) => a.seconds! - b.seconds!);
  for (const { key, kind, label, waiting } of milestones) if (boot.readiness?.[key] === undefined && expected.includes(kind)) rows.push({ label, detail: capturing ? waiting : "Not reached while the start was recorded", state: capturing ? "active" : "waiting" });
  return rows;
}

export function downloadLogs(value: unknown, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: "application/json;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `minimalrouter-${name}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
