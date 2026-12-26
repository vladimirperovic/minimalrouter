import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { PendingTransaction, Snapshot } from "../api-types";
import { apiFetch, responseError } from "./api";
import { publishAppliedTransaction } from "./configuration";
import { checkedPreview, downloadRecoveryFile, recoveryDate, snapshotName, type RecoveryPreview } from "./recovery";
import { confirmAction } from "./confirmAction";

/** Everything that saves or brings back settings. One restore at a time, and nothing arrives after the page was left. */
export function useRecoveryActions(refresh: () => void, onError: (message: string) => void, tell: (message: string) => void) {
  const [busy, setBusy] = useState("");
  const [preview, setPreview] = useState<RecoveryPreview | null>(null);
  const [flowStarted, setFlowStarted] = useState(false);
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const writing = useRef(false);

  const clearPreview = useCallback(() => {
    request.current?.abort(); request.current = null;
    setPreview(null);
    setFlowStarted(false);
    setBusy(value => value.endsWith("preview") || value === "diagnostics" ? "" : value);
  }, []);

  useEffect(() => {
    mounted.current = true;
    const hide = () => { if (document.hidden) { request.current?.abort(); request.current = null; setBusy(value => value.endsWith("preview") || value === "diagnostics" ? "" : value); } };
    document.addEventListener("visibilitychange", hide);
    return () => { mounted.current = false; request.current?.abort(); request.current = null; document.removeEventListener("visibilitychange", hide); };
  }, []);

  // A cancelled fetch may still resolve (including caches and test transports).
  // Check ownership after every await before publishing or downloading anything.
  async function read(kind: string, path: string, init: RequestInit, source?: RecoveryPreview["source"]) {
    if (writing.current) return;
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    const current = () => mounted.current && request.current === controller && !controller.signal.aborted;
    setBusy(kind); onError("");
    if (source) { setPreview(null); setFlowStarted(true); }
    try {
      const response = await apiFetch(path, { ...init, cache: "no-store", signal: controller.signal });
      if (!response.ok) throw new Error(await responseError(response, "The router did not answer this request."));
      if (source) {
        const body = await response.json() as RecoveryPreview;
        if (current()) setPreview(checkedPreview(body, source));
      } else {
        const blob = await response.blob();
        if (current()) { downloadRecoveryFile(blob, "minimalrouter-diagnostics.json"); tell("The report is downloaded. Read it before you share it."); }
      }
    } catch (error) { if (current()) { if (source) setFlowStarted(false); onError(error instanceof Error ? error.message : "The router did not answer this request."); } }
    finally { if (current()) { request.current = null; setBusy(""); } }
  }

  async function write(kind: string, task: () => Promise<void>) {
    if (writing.current) return;
    writing.current = true; request.current?.abort(); request.current = null;
    setBusy(kind); onError("");
    try { await task(); }
    catch (error) { if (mounted.current) onError(error instanceof Error ? error.message : "The router did not complete this."); }
    finally { writing.current = false; if (mounted.current) { setBusy(""); refresh(); } }
  }

  async function post(path: string, body?: unknown) {
    const response = await apiFetch(path, { method: "POST", ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
    if (!response.ok) throw new Error(await responseError(response, "The router did not complete this."));
    return response;
  }

  function selectedFile(form: FormData, key: string, maxMiB: number): File {
    const file = form.get(key);
    if (!(file instanceof File) || file.size === 0) throw new Error("Choose a file first.");
    if (file.size > maxMiB * 1024 * 1024) throw new Error(`The file is larger than ${maxMiB} MB, so it cannot be right.`);
    return file;
  }

  async function previewBackup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const form = new FormData(element);
    try {
      const upload = new FormData();
      upload.set("backup", selectedFile(form, "backup", 16));
      upload.set("current_password", String(form.get("restore_current_password") ?? ""));
      upload.set("backup_passphrase", String(form.get("restore_backup_passphrase") ?? ""));
      // Erase secrets immediately; an older request must never clear a newer input.
      element.querySelectorAll<HTMLInputElement>('input[type="password"]').forEach(input => { input.value = ""; });
      await read("backup-preview", "/api/v1/backup/import/preview", { method: "POST", body: upload }, "backup");
    } catch (error) { clearPreview(); onError((error as Error).message); }
  }

  async function previewPfSense(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const file = selectedFile(form, "pfsense_xml", 8);
      const wan = String(form.get("target_wan") ?? "").trim(), lan = String(form.get("target_lan") ?? "").trim();
      if (!wan || !lan || wan === lan) throw new Error("The Internet and the local network need two different ports.");
      // Passing the File directly keeps the complete operation abortable.
      await read("pfsense-preview", `/api/v1/import/pfsense/preview?${new URLSearchParams({ wan, lan })}`, { method: "POST", headers: { "Content-Type": "application/xml" }, body: file }, "pfsense");
    } catch (error) { clearPreview(); onError((error as Error).message); }
  }

  async function exportBackup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget, form = new FormData(element);
    const password = String(form.get("current_password") ?? "");
    element.reset();
    await write("backup-export", async () => {
      const response = await post("/api/v1/backup/export", { current_password: password });
      const blob = await response.blob();
      if (mounted.current) { downloadRecoveryFile(blob, "minimalrouter-backup.mrbak"); tell("The backup is downloaded. Keep it away from this router, together with the password."); }
    });
  }

  async function applyPreview() {
    if (!preview || !preview.assessment.can_apply || (preview.expires_at && Date.parse(preview.expires_at) <= Date.now())) return;
    if (!await confirmAction("The settings of the router are replaced with the ones you reviewed. A snapshot of the current ones is kept.", { title: "Replace the settings?", confirmLabel: "Restore" })) return;
    const chosen = preview;
    setPreview(null); // Import tokens are single-use, including rejected applies.
    await write("apply", async () => {
      const response = chosen.source === "snapshot"
        ? await post(`/api/v1/snapshots/${encodeURIComponent(chosen.snapshot_id!)}/restore`, { expected_revision: chosen.base_revision })
        : await post(`/api/v1/import/${chosen.source}/${encodeURIComponent(chosen.import_id!)}/apply`);
      const transaction = await response.json() as PendingTransaction;
      if (!transaction.id || !["Committed", "AwaitingConfirmation"].includes(transaction.state)) throw new Error("The router did not say how the restore ended. Look at its state before you try again.");
      const error = await publishAppliedTransaction(transaction);
      if (mounted.current) {
        if (error) onError(error);
        // The live banner and restore progress own provisional state. A static
        // notice would keep asking for confirmation even after rollback.
        if (transaction.state === "Committed") tell("The settings are restored.");
      }
    });
  }

  async function createSnapshot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const element = event.currentTarget, label = String(new FormData(element).get("label") ?? "").trim();
    await write("snapshot-create", async () => { await post("/api/v1/snapshots", { label }); if (mounted.current) { element.reset(); tell("Snapshot saved."); } });
  }

  async function deleteSnapshot(snapshot: Snapshot) {
    if (!await confirmAction(`${snapshotName(snapshot)}, ${recoveryDate(snapshot.created_at)}. A deleted snapshot cannot be brought back.`, { title: "Delete this snapshot?", confirmLabel: "Delete", danger: true })) return;
    if (preview?.snapshot_id === snapshot.id) setPreview(null);
    await write("snapshot-delete", async () => {
      const response = await apiFetch(`/api/v1/snapshots/${encodeURIComponent(snapshot.id)}`, { method: "DELETE" });
      if (!response.ok) throw new Error(await responseError(response, "The snapshot was not deleted."));
      if (mounted.current) tell("Snapshot deleted.");
    });
  }

  async function continueDNS(id: string) {
    await write("dns", async () => { await post(`/api/v1/recovery/operations/${encodeURIComponent(id)}/dns`); if (mounted.current) tell("DNS protection is being restored."); });
  }

  async function dismiss(id: string) {
    if (!await confirmAction("The policy from the backup is not restored. The DNS Filter keeps the one it has now.", { title: "Keep the current DNS policy?", confirmLabel: "Keep the current one" })) return;
    await write("dismiss", async () => { await post(`/api/v1/recovery/operations/${encodeURIComponent(id)}/dismiss`); });
  }

  return { busy, preview, flowStarted, clearPreview, previewBackup, previewPfSense, exportBackup, applyPreview, createSnapshot, deleteSnapshot, continueDNS, dismiss,
    previewSnapshot: (id: string) => read("snapshot-preview", `/api/v1/snapshots/${encodeURIComponent(id)}/preview`, {}, "snapshot"),
    downloadDiagnostics: () => read("diagnostics", "/api/v1/system/diagnostics", {}),
  };
}

export type RecoveryActions = ReturnType<typeof useRecoveryActions>;
