import { useEffect, useState } from "react";
import type { PendingTransaction, RouterConfig } from "../api-types";
import { Notice } from "../horizon/ui";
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

  if (expiresAt === null) return <Notice tone="warning">{transaction.state === "RecoveryRequired"
    ? "The router still has to verify the saved change. Look at Recovery." : "The router did not say until when the change can be confirmed. Reload the dashboard."}</Notice>;
  if (seconds === 0) return <Notice tone="warning">The time to confirm is over. Checking whether the previous settings are back.</Notice>;

  return <section className="hz-pending" aria-label="Pending network change">
    <strong role="timer" aria-label={`${seconds} seconds until automatic rollback`}>{seconds}</strong>
    <div>
      <h2>{recoveryRequired ? "The router could not verify the active configuration." : reviewing ? "Restore the previous settings?" : "Can you still reach the router?"}</h2>
      <p>{reviewing ? <>This change is discarded and you may lose this connection. If disconnected, reopen <a href={managementURL(config)}>{managementURL(config)}</a>.</>
        : <>The last change is on trial. Without your confirmation the previous settings return on their own in {seconds} s.
          {!recoveryRequired && candidate && <> Open <a href={candidate}>{candidate}</a>, sign in if asked, and confirm access there.</>}</>}</p>
    </div>
    {!recoveryRequired && <div className="hz-actions">
      {reviewing ? <>
        <button type="button" className="button secondary" disabled={disabled} onClick={() => setReview(false)}>Cancel</button>
        <button type="button" className="button danger" disabled={disabled} onClick={() => resolve("rollback")}>Restore previous settings</button>
      </> : <>
        {canUndo && <button type="button" className="button secondary" disabled={disabled} onClick={() => setReview(true)}>Roll back now</button>}
        <button type="button" className="button primary" disabled={disabled} onClick={() => resolve("confirm")}>Confirm access</button>
      </>}
    </div>}
  </section>;
}
