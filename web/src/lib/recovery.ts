import type { DNSFilterPolicy, PendingTransaction, RouterConfig, Snapshot } from "../api-types";
import type { ChangePreview } from "./changeReview";

export type RecoveryOperation = {
  id: string;
  source: string;
  state: string;
  transaction_id: string;
  target_revision: number;
  started_at: string;
  confirmation_deadline?: string;
  dns_policy?: DNSFilterPolicy | null;
  error?: string;
};

export type RecoveryStatus = {
  generated_at: string;
  revision: number;
  last_backup_export_at: string | null;
  snapshot_count: number;
  retention: { manual: number; automatic: number };
  pending: PendingTransaction | null;
  operation: RecoveryOperation | null;
};

export type RecoveryPreview = {
  source: "backup" | "pfsense" | "snapshot";
  import_id?: string;
  snapshot_id?: string;
  base_revision: number;
  expires_at?: string;
  expires_in_seconds?: number;
  candidate: RouterConfig;
  dns_filter?: DNSFilterPolicy | null;
  assessment: ChangePreview & { can_apply: boolean; blockers: string[]; changes: string[] };
  report?: {
    source_version?: string;
    warnings?: string[];
    unsupported_sections?: string[];
    imported?: Record<string, number>;
  };
};

export function operationActive(op?: RecoveryOperation | null) {
  return !!op && !["completed", "failed", "rolled_back", "needs_review", "dismissed"].includes(op.state);
}

const labels: Record<string, string> = {
  applying: "Applying the settings", awaiting_confirmation: "Waiting for you to confirm access", dns_pending: "DNS protection is left to restore", dns_running: "Restoring DNS protection", dns_failed: "DNS protection was not restored",
  completed: "Restore finished", failed: "Restore failed", rolled_back: "Restore taken back", needs_review: "The result has to be checked", dismissed: "Finished, with the current DNS policy",
};
export const operationLabel = (state?: string): string => state ? labels[state] ?? "Unknown state of the restore" : "No restore in progress";

/** Where a restore stands, and what comes next. */
export function operationText(op: RecoveryOperation): string {
  if (op.state === "awaiting_confirmation") return `Confirm access above before ${recoveryDate(op.confirmation_deadline)}. Without that the previous settings return.${op.dns_policy ? " DNS protection follows after that." : ""}`;
  if (op.state === "dns_pending") {
    const categories = Object.values(op.dns_policy?.categories ?? {}).filter(Boolean).length, exceptions = op.dns_policy?.exceptions?.length ?? 0;
    return `The settings are active. The backup also holds a DNS Filter policy with ${categories} ${categories === 1 ? "category" : "categories"} and ${exceptions} ${exceptions === 1 ? "exception" : "exceptions"}. Its lists are downloaded again when needed.`;
  }
  if (op.state === "dns_running") return "The router loads the policy and checks the result. You can leave this page and come back.";
  if (op.state === "completed") return "The restored settings are active, and every step is done.";
  if (op.state === "dismissed") return "The restored settings are active. The DNS Filter kept the policy it had.";
  if (op.state === "applying") return "Wait for the result before you change anything else.";
  return op.error || (op.state === "rolled_back" ? "The previous settings are active again." : "Look at the state of the router before you try another restore.");
}

export function recoveryDate(value?: string | null, missing = "Date unavailable") {
  if (!value) return missing;
  const date = new Date(value), year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return Number.isFinite(date.getTime()) ? date.toLocaleString(undefined, { month: "short", day: "numeric", year, hour: "numeric", minute: "2-digit" }) : "Date unavailable";
}

export const snapshotName = (snapshot: Snapshot): string => snapshot.label || (snapshot.kind === "automatic" ? "Before a change" : "Snapshot without a name");

export function checkedPreview(value: RecoveryPreview, source: RecoveryPreview["source"]) {
  if (!value.candidate?.system || !value.candidate?.lan || !value.candidate?.wan || !Number.isSafeInteger(value.base_revision)
    || typeof value.assessment?.can_apply !== "boolean" || !Array.isArray(value.assessment.changes) || !Array.isArray(value.assessment.blockers)
    || (source === "snapshot" ? !value.snapshot_id : !value.import_id || !Number.isFinite(Date.parse(value.expires_at ?? "")))) {
    throw new Error("The router did not send a complete review. Check the file again.");
  }
  return { ...value, source };
}

export function downloadRecoveryFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url; anchor.download = filename;
  document.body.appendChild(anchor); anchor.click(); anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
