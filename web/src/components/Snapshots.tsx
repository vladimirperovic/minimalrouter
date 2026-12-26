import { useState } from "react";
import type { Snapshot } from "../api-types";
import { count } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { Choice, Field, Notice, Section } from "../horizon/ui";
import { recoveryDate, snapshotName } from "../lib/recovery";
import type { RecoveryActions } from "../lib/useRecoveryActions";

const FIRST = 6;
type Kind = "all" | "manual" | "automatic";

/** Restore points on the router itself. */
export default function Snapshots({ snapshots, error, ready, refresh, actions }: { snapshots: Snapshot[] | null; error: string; ready: boolean; refresh: () => void; actions: RecoveryActions }) {
  const { readOnly } = useRouter();
  const [kind, setKind] = useState<Kind>("all");
  const [all, setAll] = useState(false);
  const busy = actions.busy !== "", amount = (wanted: Kind) => snapshots?.filter(item => item.kind === wanted).length ?? 0;
  const wanted = snapshots?.filter(item => kind === "all" || item.kind === kind) ?? [], shown = all ? wanted : wanted.slice(0, FIRST);

  return <Section icon="history" id="rec-snapshots" title="Snapshots" lead={<><p>Quick restore points on the disk of this router. One is saved before every change, and you can add your own.</p>
    <p>They hold the settings, not the DNS Filter policy. If the disk fails they are gone, so make backups too.</p></>}
    action={<button type="button" className="button secondary" onClick={refresh}>Refresh snapshots</button>}>
    <form className="hz-inline-form" onSubmit={event => void actions.createSnapshot(event)}>
      <Field label="Name (optional)"><input name="label" maxLength={80} placeholder="Before the firewall change" disabled={readOnly || busy} autoComplete="off" /></Field>
      <button type="submit" className="button primary" disabled={readOnly || busy || !ready}>{actions.busy === "snapshot-create" ? "Saving" : "Save a snapshot"}</button>
    </form>
    {error && <Notice tone="bad" title="The snapshots could not be read" action={<button type="button" className="button secondary small" onClick={refresh}>Retry snapshots</button>}>{error}{snapshots ? " You see the last list that arrived." : ""}</Notice>}
    {!snapshots && !error && <p className="hz-empty" role="status">Loading snapshots.</p>}
    {snapshots?.length === 0 && !error && <p className="hz-empty">No snapshots yet. The first one is saved with your next change.</p>}
    {snapshots && snapshots.length > 0 && <>
      <div className="hz-toolbar"><Choice<Kind> label="Snapshots to show" items={[["all", "All"], ["manual", `By hand ${amount("manual")}`], ["automatic", `Automatic ${amount("automatic")}`]]} value={kind} onChange={next => { setKind(next); setAll(false); }} /></div>
      {wanted.length === 0 ? <p className="hz-empty">None of this kind yet.</p> : <ul className="hz-rows" aria-label="Snapshots">{shown.map(snapshot => <li key={snapshot.id}>
        <div><strong>{snapshotName(snapshot)}</strong><small>{recoveryDate(snapshot.created_at)}, revision {snapshot.revision}{snapshot.kind === "automatic" ? ", automatic" : snapshot.kind === "manual" ? ", by hand" : ""}</small>
          <small title={`SHA-256 ${snapshot.checksum}`}>Checksum <code>{snapshot.checksum.slice(0, 12)}</code></small></div>
        <div className="hz-row-actions">
          <button type="button" className="button quiet small" disabled={readOnly || busy || Boolean(error)} aria-label={`Delete ${snapshotName(snapshot)}, revision ${snapshot.revision}`} onClick={() => void actions.deleteSnapshot(snapshot)}>Delete</button>
          <button type="button" className="button secondary small" disabled={busy || Boolean(error)} aria-label={`Review ${snapshotName(snapshot)}, revision ${snapshot.revision}`} onClick={() => void actions.previewSnapshot(snapshot.id)}>Review</button></div>
      </li>)}</ul>}
      {wanted.length > FIRST && <button type="button" className="hz-link" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${count(wanted.length, "snapshot")}`}</button>}
      <p className="hz-hint">The newest 20 of each kind are kept. The router checks a snapshot against its checksum before it restores anything.</p></>}
  </Section>;
}
