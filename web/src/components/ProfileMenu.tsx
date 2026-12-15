import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { apiFetch, useReadOnlySession } from "../lib/api";
import { isDemoMode } from "../lib/demoApi";
import "./ProfileMenu.css";

type AuditEvent = {
  event_type: string;
  timestamp: string;
  actor: string;
};

type Props = {
  open: boolean;
  setOpen: (value: boolean) => void;
  changePassword: (event: FormEvent<HTMLFormElement>) => Promise<boolean>;
  logout: () => Promise<void>;
  error: string;
  setError: (message: string) => void;
  /** Opens the one shared update dialog; this menu no longer owns its own. */
  openUpdates: () => void;
  updateAvailable: boolean;
};

export default function ProfileMenu({ open, setOpen, changePassword, logout, setError, openUpdates, updateAvailable }: Props) {
  const readOnly = useReadOnlySession();
  const trigger = useRef<HTMLButtonElement>(null);
  const [panel, setPanel] = useState<"account" | "password">("account");
  const [lastLogin, setLastLogin] = useState<AuditEvent | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    trigger.current?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      setOpen(false);
      trigger.current?.focus();
    };
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", escape);
    };
  }, [open, setOpen]);

  useEffect(() => {
    if (!open) return;
    void apiFetch("/api/v1/audit/events")
      .then(res => res.ok ? res.json() : Promise.reject())
      .then((body: { events?: AuditEvent[] }) => {
        const data = Array.isArray(body.events) ? body.events : [];
        const logins = data.filter((e) => e.event_type === "auth.login_succeeded");
        const prior = logins.length > 1 ? logins[1] : logins.length === 1 ? logins[0] : null;
        setLastLogin(prior);
      })
      .catch(() => undefined);
  }, [open]);

  const submitPassword = async (event: FormEvent<HTMLFormElement>) => {
    setError("");
    if (await changePassword(event)) setOpen(false);
  };

  return (
    <div className="profile-menu" ref={rootRef}>
      <button
        ref={trigger}
        className={`classic-account-button${open ? " is-open" : ""}`}
        onClick={() => setOpen(!open)}
        type="button"
        aria-controls={open ? "account-options" : undefined}
        aria-expanded={open}
        title="Account"
      >
        <span className="classic-account-monogram" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="8" r="3.4" />
            <path d="M5.5 20v-1.7c0-3.1 2.9-5.6 6.5-5.6s6.5 2.5 6.5 5.6V20" />
          </svg>
        </span>
        <strong>{readOnly ? "Read-only" : "Admin"}</strong>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m8 10 4 4 4-4" /></svg>
      </button>
      {open && (
        <div id="account-options" className="profile-menu-pop" role="group" aria-label="Account settings">
          {panel === "account" ? (
            <>
              <div className="profile-menu-header">
                <strong>{readOnly ? "Read-only session" : "Administrator"}</strong>
                <small>{lastLogin ? `Last login ${new Date(lastLogin.timestamp).toLocaleString()} from ${lastLogin.actor}` : "First login on this browser"}</small>
              </div>
              {!isDemoMode && (
                <button type="button" className="profile-menu-item" onClick={() => { setOpen(false); openUpdates(); }}>
                  Software update{updateAvailable ? " — new version available" : ""}
                </button>
              )}
              {!readOnly && <button type="button" className="profile-menu-item" onClick={() => setPanel("password")}>Change password</button>}
              <button type="button" className="profile-menu-item is-danger" onClick={() => void logout()}>Sign out</button>
            </>
          ) : (
            <>
              <div className="profile-menu-header">
                <strong>Change password</strong>
                <small>Minimum 12 characters. Signs you out of every session.</small>
              </div>
              <form className="profile-menu-form" onSubmit={submitPassword}>
                <input autoComplete="current-password" name="old_password" placeholder="Current password" required type="password" />
                <input autoComplete="new-password" minLength={12} name="new_password" placeholder="New password" required type="password" />
                <input autoComplete="new-password" minLength={12} name="confirm_password" placeholder="Confirm new password" required type="password" />
                <div className="profile-menu-actions">
                  <button type="button" className="button secondary small" onClick={() => setPanel("account")}>Back</button>
                  <button type="submit" className="button primary small">Update password</button>
                </div>
              </form>
            </>
          )}
        </div>
      )}
    </div>
  );
}
