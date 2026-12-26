import { useMenu } from "../lib/useMenu";
import type { SectionID } from "./places";
import { Icon, PageLink, State, type Tone } from "./ui";

export type Alert = { text: string; tone: Tone; to: SectionID };

/** Everything that waits for the operator. Each line opens the page where it can be settled. */
export default function Notifications({ alerts, open, setOpen }: { alerts: Alert[]; open: boolean; setOpen: (open: boolean) => void }) {
  const [host, trigger] = useMenu(open, setOpen);
  const summary = alerts.map(alert => alert.text).join(" ") || "No active appliance alerts. All health checks are passing.";
  return <div className="hz-menu" ref={host}>
    <button ref={trigger} type="button" className="hz-round" title="Notifications" aria-label={`Notifications: ${summary}`} aria-expanded={open}
      aria-controls="notification-list" onClick={() => setOpen(!open)}><Icon name="bell" />{alerts.length > 0 && <i aria-hidden="true" className={alerts.some(alert => alert.tone === "bad") ? "is-bad" : undefined} />}</button>
    {open && <section id="notification-list" className="hz-panel hz-alerts" aria-label="Notifications" role="status">
      {alerts.length === 0 ? <p>{summary}</p> : <ul>{alerts.map(alert => <li key={alert.text}>
        <PageLink to={alert.to} onClick={() => setOpen(false)}><State tone={alert.tone}>{alert.text}</State><Icon name="arrow" /></PageLink></li>)}</ul>}
    </section>}
  </div>;
}
