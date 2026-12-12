import { useEffect, useState } from "react";
import type { PendingTransaction, RouterConfig } from "../api-types";
import { managementURL } from "../lib/network";

type Props = {
  transaction: PendingTransaction & { expiresAt: number | null };
  config: RouterConfig;
  disabled: boolean;
  recoveryRequired: boolean;
  refresh: () => void;
  resolve: (action: "confirm" | "rollback") => void;
};

function secondsLeft(expiresAt: number | null) {
  return expiresAt === null ? 0 : Math.max(0, Math.ceil((expiresAt - performance.now()) / 1000));
}

export default function PendingChangeBanner({ transaction, config, disabled, recoveryRequired, refresh, resolve }: Props) {
  const { expiresAt } = transaction;
  const [seconds, setSeconds] = useState(() => secondsLeft(expiresAt));
  const [review, setReview] = useState(false);

  // Keep the one-second updates local to the banner. After expiry, allow time
  // for the router to restore and verify the previous configuration.
  useEffect(() => {
    let timer = 0;
    const tick = () => {
      const remaining = secondsLeft(expiresAt);
      setSeconds(remaining);
      if (remaining > 0) timer = window.setTimeout(tick, 1000);
      else if (expiresAt !== null) timer = window.setTimeout(refresh, 3000);
    };
    tick();
    return () => window.clearTimeout(timer);
  }, [expiresAt, refresh]);

  const candidate = transaction.management_url || (transaction.config && transaction.config.lan.ip_address !== config.lan.ip_address
    ? managementURL(transaction.config) : "");
  const canUndo = transaction.rollback_available === true && transaction.state === "AwaitingConfirmation";
  const reviewing = review && canUndo;

  if (expiresAt === null) {
    return <div className="dashboard-alert is-warning" role="status">
      {transaction.state === "RecoveryRequired" ? "The saved change still needs runtime verification. Check recovery status." : "Confirmation deadline unavailable. Refresh the dashboard to check this change."}
    </div>;
  }
  if (seconds === 0) {
    return <div className="dashboard-alert is-warning" role="status">The confirmation window has closed. Checking rollback status…</div>;
  }

  return <div className="dashboard-alert is-warning pending-change" role="region" aria-label="Pending network change">
    <div>
      {recoveryRequired ? "The router could not verify the active configuration."
        : reviewing ? "Discard this change and restore the previous settings? You may lose this connection."
        : "A connectivity-critical change is awaiting confirmation."}
      {" "}Automatic rollback in <strong role="timer">{seconds}s</strong>.
      {reviewing && <span> If disconnected, reopen <a href={managementURL(config)}>{managementURL(config)}</a>.</span>}
      {!reviewing && !recoveryRequired && candidate && <span> Open <a href={candidate}>the candidate dashboard address</a>, sign in if requested, then confirm access.</span>}
    </div>
    {!recoveryRequired && <div className="pending-change-actions">
      {reviewing ? <>
        <button type="button" className="button secondary" disabled={disabled} onClick={() => setReview(false)}>Cancel</button>
        <button type="button" className="button danger" disabled={disabled} onClick={() => resolve("rollback")}>Restore previous settings</button>
      </> : <>
        {canUndo && <button type="button" className="button secondary" disabled={disabled} onClick={() => setReview(true)}>Roll back now</button>}
        <button type="button" className="button primary" disabled={disabled} onClick={() => resolve("confirm")}>Confirm access</button>
      </>}
    </div>}
  </div>;
}
