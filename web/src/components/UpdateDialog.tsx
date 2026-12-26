import { useModalFocus } from "../lib/useModalFocus";
import type { FormEvent } from "react";
import { Field, Fold, Icon, Notice, Reading, Readings } from "../horizon/ui";
import {
  isTerminal,
  UPDATE_BLOCK_EXPLANATION,
  UPDATE_PHASE_LABEL,
  type UpdatesController,
} from "../lib/updates";

type Props = {
  controller: UpdatesController;
  onClose: () => void;
  readOnly?: boolean;
};

function formatWhen(value?: string) {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "";
  return parsed.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
}

/** The single update surface: the footer and the account menu both open it, so there is one state and one flow. */
export default function UpdateDialog({ controller, onClose, readOnly = false }: Props) {
  const { status, active, busy, error, reconnecting, checkNow, install, setChannel, uploadSignedBuild } = controller;
  const dialogRef = useModalFocus(true, onClose);

  const operation = status?.operation ?? null;
  const phase = operation ? UPDATE_PHASE_LABEL[operation.state] : "";
  const blocked = status?.blocked_reason ?? "";
  const blockedText = blocked && blocked !== "already_current" ? UPDATE_BLOCK_EXPLANATION[blocked] ?? "" : "";
  const installable = Boolean(status?.can_install && status?.update_available) && !readOnly && !active;
  // "Up to date" may only be claimed on the strength of a check that actually
  // succeeded. No status, a reported error, a stale answer or a check that has
  // never succeeded all mean the same thing: unknown.
  const checkSucceeded = Boolean(status?.last_successful_check_at) && !status?.stale && !status?.check_error;
  const checkFailed = !checkSucceeded;

  const submitUpload = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void uploadSignedBuild(new FormData(event.currentTarget));
  };

  return <div className="hz-veil" role="presentation">
    <div aria-labelledby="update-dialog-title" aria-modal="true" className="hz-dialog hz-update" ref={dialogRef} role="dialog">
      <header><h2 id="update-dialog-title">Software update</h2>
        <button aria-label="Close" className="hz-round" onClick={onClose} type="button"><Icon name="close" /></button></header>
      <div className="hz-dialog-body">
        <Readings compact>
          <Reading label="Installed">{status?.current_version || "Unknown"}</Reading>
          <Reading label="Running now">{status?.running_version || "Unknown"}</Reading>
          <Reading label="Available">{status?.target_version ? `v${status.target_version}${status.prerelease ? " (Beta)" : ""}` : "None"}</Reading>
        </Readings>
        {status?.last_successful_check_at && <p className="hz-hint">Last successful check: {formatWhen(status.last_successful_check_at)}</p>}

        {/* A failed or stale check is reported as unknown, never as up to date. */}
        {checkFailed && <Notice tone="warning">Update check unavailable{status?.rate_limited ? ": the release service asked us to wait." : "."}{" "}The appliance cannot confirm whether a newer release exists.</Notice>}
        {checkSucceeded && !status?.update_available && !operation && <Notice tone="good">This appliance is on the newest published release.</Notice>}
        {status?.pending_version && <Notice tone="warning">Verified release {status.pending_version} is already waiting to be activated.</Notice>}
        {blockedText && <Notice tone="warning">{blockedText}</Notice>}

        {status?.update_available && status.release_notes && <Fold summary={`What changed in v${status.target_version}`}>
          {/* Release notes are author-controlled text and are rendered as text: never as markup. */}
          <pre>{status.release_notes}</pre>
          {status.release_url && <a href={status.release_url} rel="noreferrer noopener" target="_blank">Open the release page</a>}
        </Fold>}
        {status?.update_available && installable && <p>The router downloads v{status.target_version}, checks its signature, switches to the spare slot and restarts its services.
          Management and routing stop briefly. If the new version does not become healthy, the previous one is restored automatically.</p>}

        {operation && <div className="hz-operation" role="status" aria-live="polite">
          <strong>{reconnecting && !isTerminal(operation.state) ? "Reconnecting" : phase}</strong><span>v{operation.from_version} to v{operation.target_version}</span>
          {!isTerminal(operation.state) && <progress aria-label="Update in progress" />}
          {operation.state === "rolled_back" && <p>The previous version v{operation.from_version} is running again.{operation.error ? ` ${operation.error}` : ""}</p>}
          {operation.state === "failed" && <p>{operation.error || "The update did not complete."}</p>}
          {operation.state === "recovery_required" && <p>{operation.error || "This appliance needs attention before another update."}</p>}
          {operation.state === "succeeded" && <p>v{operation.target_version} is running. Reloading the dashboard.</p>}
        </div>}
        {error && <Notice tone="bad">{error}</Notice>}

        {!readOnly && <fieldset className="hz-options-row" disabled={busy || active}><legend>Release channel</legend><div className="hz-choice">
          <label><input aria-label="Stable releases only" checked={status?.channel === "stable"} name="update-channel" onChange={() => void setChannel("stable")} type="radio" />Stable only</label>
          <label><input aria-label="Include Beta releases" checked={status?.channel === "beta"} name="update-channel" onChange={() => void setChannel("beta")} type="radio" />Include Beta releases</label>
        </div></fieldset>}
        {!readOnly && <Fold summary="Install a signed build from a file">
          <form onSubmit={submitUpload} className="hz-form">
            <Field label="Signed manifest"><input accept=".json,application/json" disabled={busy || active} name="manifest" required type="file" /></Field>
            <Field label="Release archive"><input accept=".tar.gz,.tgz,application/gzip" disabled={busy || active} name="archive" required type="file" /></Field>
            <p className="hz-hint">Use the archive for this appliance's architecture together with its signed <code>.manifest.json</code>. Unsigned, altered, wrong-architecture, same-version or older builds are rejected by the updater.</p>
            <div className="hz-actions"><button className="button secondary small" disabled={busy || active} type="submit">Upload signed build</button></div>
          </form>
        </Fold>}
      </div>
      <footer>
        <button className="button quiet" disabled={busy || readOnly} onClick={() => void checkNow()} type="button">{busy ? "Checking" : "Check now"}</button>
        <span className="hz-spacer" />
        <button className="button secondary" onClick={onClose} type="button">Close</button>
        <button className="button primary" disabled={!installable || busy} onClick={() => void install()} type="button">{active ? "Updating" : status?.target_version ? `Update to v${status.target_version}` : "Update"}</button>
      </footer>
    </div>
  </div>;
}
