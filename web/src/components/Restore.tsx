import { useEffect, useState, type RefObject } from "react";
import { count, words } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { Notice, Reading, Readings, Section, State, type Tone } from "../horizon/ui";
import { reviewOf } from "../lib/changeReview";
import { operationLabel, operationText, recoveryDate, type RecoveryPreview, type RecoveryStatus } from "../lib/recovery";
import type { RecoveryActions } from "../lib/useRecoveryActions";

const steps = ["Check", "Review", "Apply", "Confirm access", "DNS protection", "Done"];
const ended = ["failed", "rolled_back", "needs_review", "dismissed"], troubled = ["failed", "rolled_back", "needs_review", "dns_failed"];
const sources: Record<string, string> = { backup: "Encrypted backup", snapshot: "Snapshot", pfsense: "pfSense settings" };

/** The six steps of a restore. The router keeps the state, so a reload or another device shows the same step. */
export function RestoreProgress({ status, fresh, preview, actions }: { status: RecoveryStatus | null; fresh: boolean; preview: RecoveryPreview | null; actions: RecoveryActions }) {
  const { readOnly } = useRouter();
  const op = status?.operation, state = op?.state ?? "", checking = actions.busy.endsWith("preview"), applying = actions.busy === "apply";
  const at = checking ? 0 : applying ? 2 : preview ? 1 : !op ? 0 : state === "applying" ? 2 : state === "awaiting_confirmation" ? 3 : state.startsWith("dns_") ? 4 : 5;
  const tone: Tone = checking || applying || preview ? "neutral" : troubled.includes(state) ? "bad" : state === "completed" || state === "dismissed" ? "good" : "warning";
  const showDNS = Boolean(op?.dns_policy) && ["awaiting_confirmation", "dns_pending", "dns_running", "dns_failed"].includes(state);
  const canDNS = !readOnly && fresh && !status?.pending && (state === "dns_pending" || state === "dns_failed");

  return <Section id="rec-progress" title="Restore" className="hz-restore" action={<State tone={tone}>{checking ? "Checking" : applying ? "Applying the settings" : preview ? "Waiting for your review" : operationLabel(op?.state)}</State>}>
    <ol className="hz-stops">{steps.map((label, i) => {
      const done = i < at && (Boolean(preview) || !ended.includes(state)), skipped = !preview && op && ((i === 4 && !op.dns_policy) || (i === 3 && at > 3));
      return <li key={label} aria-current={i === at ? "step" : undefined} className={i === at ? `is-current is-${tone}` : done ? "is-done" : undefined}><strong>{label}</strong>
        {skipped && <small>{i === 4 ? "Not in this one" : "Done or not needed"}</small>}</li>;
    })}</ol>
    {op && !preview && !checking && !applying && <div className="hz-verdict" aria-live="polite">
      <h3>{operationLabel(op.state)}</h3>
      <p>{operationText(op)}</p>
      {op.error && ["dns_pending", "dns_running"].includes(state) && <p className="hz-error">{op.error}</p>}
      <p className="hz-hint">{sources[op.source] ?? words(op.source)}, started {recoveryDate(op.started_at)}</p>
      {showDNS && <div className="hz-actions"><button type="button" className="button primary" disabled={!canDNS || actions.busy !== ""} onClick={() => void actions.continueDNS(op.id)}>{state === "dns_running" ? "Restoring DNS protection" : state === "dns_failed" ? "Try DNS protection again" : "Restore DNS protection"}</button>
        {canDNS && <button type="button" className="button quiet" disabled={actions.busy !== ""} onClick={() => void actions.dismiss(op.id)}>Keep the current policy</button>}</div>}
    </div>}
  </Section>;
}

const titles = { backup: "Review the backup", snapshot: "Review the snapshot", pfsense: "Review the pfSense settings" };
const accept = { backup: "Restore this backup", snapshot: "Restore this snapshot", pfsense: "Take over these settings" };

/** What would change, before anything does. */
export function RestoreReview({ preview, revision, blocked, actions, heading }: { preview: RecoveryPreview; revision: number; blocked: boolean; actions: RecoveryActions; heading: RefObject<HTMLHeadingElement | null> }) {
  const { readOnly } = useRouter();
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const { assessment, candidate, report, source } = preview, review = reviewOf(assessment);
  const seconds = preview.expires_at ? Math.max(0, Math.floor((Date.parse(preview.expires_at) - now) / 1000)) : null;
  const stale = preview.base_revision !== revision, expired = seconds === 0;
  const imported = Object.entries(report?.imported ?? {}), warnings = report?.warnings ?? [], unsupported = report?.unsupported_sections ?? [];

  return <Section id="rec-review" headingRef={heading} title={titles[source]} className="hz-review" lead={<><p>Nothing has changed yet.</p>
    <p>{seconds === null ? `Compared with revision ${preview.base_revision}, the settings in use.` : expired ? "The time for this review is over." : <>This review is valid for {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")} more. It compares with revision {preview.base_revision}.</>}</p></>}
    action={<State tone={assessment.can_apply ? review.tone : "bad"}>{assessment.can_apply ? review.risk : "Cannot be restored"}</State>}>
    {assessment.blockers.length > 0 && <Notice tone="bad" title="This stands in the way"><ul className="hz-bullets">{assessment.blockers.map(item => <li key={item}>{item}</li>)}</ul></Notice>}
    <Readings label="Settings that would be restored">
      <Reading label="Router name">{candidate.system.hostname}</Reading>
      <Reading label="Address on the local network" note={`Port ${candidate.lan.interface}`}>{candidate.lan.ip_address}</Reading>
      <Reading label="Internet port">{candidate.wan.interface}</Reading>
    </Readings>
    <div className="hz-reviewed">
      <div><h3>What changes</h3>{review.changes.length > 0 ? <ul className="hz-bullets">{review.changes.map(change => <li key={change}>{change}</li>)}</ul>
        : <p>{assessment.can_apply ? "Nothing. The settings are the same as now." : "That can be said once the points above are solved."}</p>}</div>
      <div><h3>What to expect</h3>{review.expect && <p>{review.expect}</p>}
        <p>{preview.dns_filter ? "The DNS Filter policy follows in a step of its own." : "The DNS Filter keeps its current policy."}</p></div>
    </div>
    {review.warnings.length > 0 && <div><h3>Good to know</h3><ul className="hz-bullets">{review.warnings.map(item => <li key={item}>{item}</li>)}</ul></div>}
    {report && <>
      {imported.length > 0 && <Readings compact label="Taken over from pfSense">{imported.map(([key, amount]) => <Reading key={key} label={words(key)}>{amount}</Reading>)}</Readings>}
      {warnings.length > 0 && <Notice tone="warning" title={count(warnings.length, "point to check", "points to check")}><ul className="hz-bullets">{warnings.map(item => <li key={item}>{item}</li>)}</ul></Notice>}
      {unsupported.length > 0 && <div><h3>Not taken over</h3><ul className="hz-bullets">{unsupported.map(item => <li key={item}>{item}</li>)}</ul></div>}
      <p className="hz-hint">Port forwards from the Internet stay off. Services on your network are reached through WireGuard.</p></>}
    {(stale || expired) && <p className="hz-error" role="alert">{stale ? "The settings changed in the meantime. Check the file again." : "This review has expired. Check the file again."}</p>}
    {blocked && <p className="hz-error">Another change or restore has to finish first, or the state of the router is not known.</p>}
    <div className="hz-actions"><button type="button" className="button primary" disabled={readOnly || blocked || stale || expired || !assessment.can_apply || actions.busy !== ""} onClick={() => void actions.applyPreview()}>{accept[source]}</button>
      <button type="button" className="button quiet" disabled={actions.busy !== ""} onClick={actions.clearPreview}>Discard</button></div>
  </Section>;
}
