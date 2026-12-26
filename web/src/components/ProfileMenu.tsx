import { useEffect, useState } from "react";
import { eventActor } from "../lib/events";
import { Icon, PageLink } from "../horizon/ui";
import { apiFetch, useReadOnlySession } from "../lib/api";
import { useMenu } from "../lib/useMenu";

type AuditEvent = {
  event_type: string;
  timestamp: string;
  actor: string;
};

type Props = {
  open: boolean;
  setOpen: (value: boolean) => void;
  logout: () => Promise<void>;
  /** Opens the one shared update dialog; this menu no longer owns its own. */
  openUpdates: () => void;
  updateAvailable: boolean;
};

export default function ProfileMenu({ open, setOpen, logout, openUpdates, updateAvailable }: Props) {
  const readOnly = useReadOnlySession();
  const [host, trigger] = useMenu(open, setOpen);
  const [lastLogin, setLastLogin] = useState<AuditEvent | null>(null);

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

  return <div className="hz-menu" ref={host}>
    <button ref={trigger} className="hz-account" onClick={() => setOpen(!open)} type="button" aria-controls={open ? "account-options" : undefined} aria-expanded={open} title="Account">
      <Icon name="account" /><span>{readOnly ? "Read-only" : "Admin"}</span>{updateAvailable && <i aria-hidden="true" />}</button>
    {open && <div id="account-options" className="hz-panel hz-account-panel" role="group" aria-label="Account settings">
      <header><strong>{readOnly ? "Read-only session" : "Administrator"}</strong>
        <small>{lastLogin ? `Last login ${new Date(lastLogin.timestamp).toLocaleString()} from ${eventActor(lastLogin.actor)}` : "No earlier login is recorded"}</small></header>
      <button type="button" onClick={() => { setOpen(false); openUpdates(); }}>{updateAvailable ? "Software update: new version available" : "Software update"}</button>
      {!readOnly && <PageLink to="security" place="sec-password" onClick={() => setOpen(false)}>Change password</PageLink>}
      <a href={`${import.meta.env.BASE_URL}help.html`} target="_blank" rel="noreferrer">Help and operator guide</a>
      <PageLink to="about" onClick={() => setOpen(false)}>About this router</PageLink>
      <button type="button" className="is-bad" onClick={() => void logout()}>Sign out</button>
    </div>}
  </div>;
}
