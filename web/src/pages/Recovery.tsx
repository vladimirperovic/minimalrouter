import { useCallback, useEffect, useRef, useState } from "react";
import type { Snapshot } from "../api-types";
import { RestoreProgress, RestoreReview } from "../components/Restore";
import Snapshots from "../components/Snapshots";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { CopyButton, Field, Fold, Notice, PageIndex, Reading, Section, State, type Tone } from "../horizon/ui";
import { apiFetch, responseError } from "../lib/api";
import { operationActive, operationLabel, recoveryDate, type RecoveryStatus } from "../lib/recovery";
import { useRecoveryActions, type RecoveryActions } from "../lib/useRecoveryActions";
import { useVisiblePolling } from "../lib/useVisiblePolling";

const DAY = 86_400_000;

/** The state of a restore and the snapshots. More often while something waits for an answer. */
function useRecovery() {
  const [status, setStatus] = useState<RecoveryStatus | null>(null);
  const [statusError, setStatusError] = useState("");
  const [snapshots, setSnapshots] = useState<Snapshot[] | null>(null);
  const [snapshotError, setSnapshotError] = useState("");
  const [turn, setTurn] = useState(0);
  const refresh = useCallback(() => setTurn(value => value + 1), []);
  const loadStatus = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/recovery/status", { signal, cache: "no-store" });
      if (!response.ok) throw new Error(await responseError(response, "The router did not answer."));
      const body = await response.json() as RecoveryStatus;
      if (!Number.isSafeInteger(body.revision) || !body.generated_at || !body.retention) throw new Error("The router did not send a complete answer.");
      if (!signal.aborted) { setStatus(body); setStatusError(""); }
      return body.pending || operationActive(body.operation) ? 5_000 : 30_000;
    } catch (e) { if (!signal.aborted) setStatusError(e instanceof Error ? e.message : "The router did not answer."); }
  }, []);
  const loadSnapshots = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/snapshots", { signal, cache: "no-store" });
      if (!response.ok) throw new Error(await responseError(response, "The router did not answer."));
      const items = (await response.json() as { snapshots?: Snapshot[] }).snapshots;
      if (!Array.isArray(items) || items.some(item => typeof item.id !== "string" || typeof item.checksum !== "string")) throw new Error("The router did not send a complete answer.");
      if (!signal.aborted) { setSnapshots(items); setSnapshotError(""); }
    } catch (e) { if (!signal.aborted) setSnapshotError(e instanceof Error ? e.message : "The router did not answer."); }
  }, []);
  useVisiblePolling(loadStatus, 5_000, true, String(turn));
  useVisiblePolling(loadSnapshots, 30_000, true, String(turn));
  useEffect(() => {
    const events = ["minimalrouter:config-applied", "minimalrouter:transaction-resolved"];
    events.forEach(name => window.addEventListener(name, refresh));
    return () => events.forEach(name => window.removeEventListener(name, refresh));
  }, [refresh]);
  return { status, statusError, snapshots, snapshotError, refresh };
}

function Backup({ actions }: { actions: RecoveryActions }) {
  const { readOnly } = useRouter(), busy = actions.busy !== "";
  return <Section icon="download" span={6} id="rec-backup" title="Make a backup" lead={<><p>Keep an encrypted copy off the router. You can restore it on another machine.</p></>}>
    <form className="hz-inline-form" onSubmit={event => void actions.exportBackup(event)}>
      <Field label="Current password" hint="It also locks the file. If you change the password later, this file still opens with the one from today."><input type="password" name="current_password" autoComplete="current-password" minLength={12} required disabled={readOnly || busy} /></Field>
      <button type="submit" className="button primary" disabled={readOnly || busy}>{actions.busy === "backup-export" ? "Encrypting" : "Download backup"}</button>
    </form>
    <div className="hz-reviewed"><div><h3>In the file</h3><ul className="hz-bullets"><li>All settings, with their passwords and keys</li><li>The policy of the DNS Filter</li></ul></div>
      <div><h3>Not in the file</h3><ul className="hz-bullets"><li>Downloaded block lists</li><li>Traffic, DNS history and logs</li></ul></div></div>
  </Section>;
}

function RestoreFile({ actions }: { actions: RecoveryActions }) {
  const { config, readOnly } = useRouter(), busy = actions.busy !== "";
  const [older, setOlder] = useState(false);
  return <Section icon="upload" span={6} id="rec-restore" title="Restore from a file" lead={<><p>Check the file and review changes before applying. A snapshot keeps your current settings.</p></>}>
    <form className="hz-form" onSubmit={event => void actions.previewBackup(event)} onChange={actions.clearPreview}>
      <div className="hz-fields">
        <Field label="Backup file" wide hint="A file that ends with .mrbak"><input type="file" name="backup" accept=".mrbak,application/json" required disabled={readOnly} /></Field>
        <Field label="Current password"><input type="password" name="restore_current_password" autoComplete="current-password" required disabled={readOnly} /></Field>
        {older && <Field label="Password of the backup"><input type="password" name="restore_backup_passphrase" autoComplete="off" required disabled={readOnly} /></Field>}
      </div>
      <label className="hz-check"><input type="checkbox" checked={older} disabled={readOnly} onChange={event => setOlder(event.target.checked)} /><span>The backup was made with another password</span></label>
      <div className="hz-actions"><button type="submit" className="button secondary" disabled={readOnly || busy}>{actions.busy === "backup-preview" ? "Checking" : "Check the backup"}</button></div>
    </form>
    <Fold summary="Coming from pfSense" note="Read a config.xml">
      <form className="hz-form" onSubmit={event => void actions.previewPfSense(event)} onChange={actions.clearPreview}>
        <div className="hz-fields">
          <Field label="pfSense config.xml" wide><input type="file" name="pfsense_xml" accept=".xml,application/xml,text/xml" required disabled={readOnly} /></Field>
          <Field label="Port for the Internet" hint="The names of ports differ from pfSense, so they are chosen here."><input name="target_wan" defaultValue={config.wan.interface} required disabled={readOnly} autoComplete="off" /></Field>
          <Field label="Port for the local network"><input name="target_lan" defaultValue={config.lan.interface} required disabled={readOnly} autoComplete="off" /></Field>
        </div>
        <div className="hz-actions"><button type="submit" className="button secondary" disabled={readOnly || busy}>{actions.busy === "pfsense-preview" ? "Reading" : "Check the pfSense file"}</button></div>
      </form>
    </Fold>
  </Section>;
}

function Command({ name, note, command }: { name: string; note: string; command: string }) {
  const code = useRef<HTMLElement>(null);
  return <li><div><strong>{name}</strong><small>{note}</small><p className="hz-command"><code ref={code}>{command}</code><CopyButton value={command} label={`Copy: ${name}`} target={code} /></p></div></li>;
}

/** What still works when the dashboard does not open. */
function Console() {
  const { config } = useRouter();
  return <Section icon="terminal" span={7} id="rec-console" title="When the dashboard does not open" lead={<><p>Connect a screen and a keyboard to the router, or open the console of the virtual machine, and sign in as root.</p><p>None of this can be reached over the network.</p></>}>
    <ul className="hz-rows is-tight" aria-label="Commands on the console">
      <Command name="Recovery menu" note="Shows the steps below one by one." command="router-recovery" />
      <Command name="New password" note="Type the new password and press Enter. Two-factor sign-in is turned off and every session ends." command="router-recovery reset-auth --password-stdin --disable-totp" />
      <Command name="Repair the local network" note="Keeps valid reservations. Note any removed addresses and the undo snapshot before restarting." command={`router-recovery set-lan --interface ${config.lan.interface} --cidr ${config.lan.cidr}`} />
      <Command name="Report for support" note="The same report as above, without passwords and keys." command="router-recovery support-bundle" />
    </ul>
    <p className="hz-hint">The menu can also restore a snapshot and return everything to the first set-up.</p>
  </Section>;
}

export default function Recovery() {
  const { config, setError, tell } = useRouter();
  const { status, statusError, snapshots, snapshotError, refresh } = useRecovery();
  const actions = useRecoveryActions(refresh, setError, tell);
  const review = useRef<HTMLHeadingElement>(null);
  const [observed, setObserved] = useState<string | null>(null);
  const { preview } = actions, operation = status?.operation, pending = status?.pending, active = operationActive(operation);
  // A finished restore stays in view until the page is left.
  if (operation && !["completed", "dismissed"].includes(operation.state) && operation.id !== observed) setObserved(operation.id);
  useEffect(() => {
    if (!preview) return;
    review.current?.focus({ preventScroll: true });
    document.getElementById("rec-review")?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [preview]);

  const fresh = Boolean(status) && !statusError, blocked = !fresh || Boolean(pending) || active;
  const progress = actions.flowStarted || Boolean(operation && (observed === operation.id || !["completed", "dismissed"].includes(operation.state)));
  const last = status?.last_backup_export_at ? Date.parse(status.last_backup_export_at) : NaN, age = Math.floor((Date.now() - last) / DAY);
  // The same limits as the health check of the router: a week and a month.
  const backup: Tone = !status ? "neutral" : !Number.isFinite(last) ? "warning" : age <= 7 ? "good" : age <= 30 ? "warning" : "bad";
  const tone: Tone = !status ? "neutral" : pending || active ? "warning" : backup;
  const saved = snapshots?.length ?? status?.snapshot_count;

  return <div id="recovery">
    <PageScene tone={tone} lead={<p>Two ways back: a snapshot on this router, or an encrypted file you keep elsewhere.</p>} facts={<>
      <Reading label="Last backup" note="A file you downloaded">{status ? recoveryDate(status.last_backup_export_at, "None recorded") : statusError ? "Unknown" : "Loading"}</Reading>
      <Reading label="Snapshots" note={snapshotError ? "The list could not be read" : "On this router"}>{saved === undefined ? snapshotError ? "Unknown" : "Loading" : saved}</Reading>
      <Reading label="Waiting for confirmation" note={pending?.confirmation_deadline ? `Until ${recoveryDate(pending.confirmation_deadline)}` : "Risky changes return on their own"}>{!status ? statusError ? "Unknown" : "Loading" : pending ? "Yes" : "Nothing"}</Reading>
      <Reading label="Unfinished restore" note={active ? "The router remembers the step" : undefined}>{!status ? statusError ? "Unknown" : "Loading" : active ? operationLabel(operation?.state) : "None"}</Reading>
    </>}>
      <State tone={tone}>{!status ? statusError ? "State unknown" : "Reading the state" : pending ? "Confirm access" : active ? operationLabel(operation?.state) : backup === "good" ? "Recent backup" : Number.isFinite(last) ? "Time for a new backup" : "No backup yet"}</State>
      {Number.isFinite(last) ? <strong>{age === 0 ? "Today" : age} <small>{age === 0 ? "a backup was made" : age === 1 ? "day since the last backup" : "days since the last backup"}</small></strong> : <p className="hz-hostname">{status ? "Make the first backup" : "Waiting for the router"}</p>}
      <p>Settings at revision {config.revision}</p>
    </PageScene>

    <div className="hz-page">
      <PageIndex items={[["rec-backup", "Make a backup"], ["rec-restore", "Restore"], ["rec-snapshots", "Snapshots"], ["rec-report", "Report"], ["rec-console", "Without the dashboard"]]} />
      {statusError && <Notice tone="bad" title="The state of the recovery is unknown" action={<button type="button" className="button secondary small" onClick={refresh}>Retry status</button>}>{statusError}{status && " What you see may be old."} Restoring is paused until the router answers.</Notice>}
      {progress && <RestoreProgress status={status} fresh={fresh} preview={preview} actions={actions} />}
      {preview && <RestoreReview preview={preview} revision={status?.revision ?? config.revision} blocked={blocked} actions={actions} heading={review} />}

      <Backup actions={actions} />
      <RestoreFile actions={actions} />
      <Snapshots snapshots={snapshots} error={snapshotError} ready={fresh && !pending} refresh={refresh} actions={actions} />
      <Section icon="file" span={5} id="rec-report" title="Report for troubleshooting" lead="Health, load and the last recovery events in one file. It cannot restore anything.">
        <p>Passwords and keys are left out. Names and addresses from your network may be in it, so read it before you give it to someone.</p>
        <div className="hz-actions"><button type="button" className="button secondary" disabled={actions.busy !== ""} onClick={() => void actions.downloadDiagnostics()}>{actions.busy === "diagnostics" ? "Collecting" : "Download report"}</button></div>
      </Section>
      <Console />
    </div>
  </div>;
}
