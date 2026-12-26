import { duration } from "../horizon/format";
import { PageLink, Section, State } from "../horizon/ui";
import { useBootActivity, type BootServices } from "../lib/useBootActivity";

const seconds = (value: number) => value === 0 ? "Start" : value < 60 ? `${Number(value.toFixed(1))} s` : duration(value);

/** Every service on one time axis, so the slow one is the long one. */
export default function BootActivityPanel(services: BootServices) {
  const { rows, live, unavailable } = useBootActivity(services);
  const longest = Math.max(1, ...rows.map(row => row.seconds ?? 0));
  return <Section icon="power" span={6} title="Last start" id="boot-activity" lead="When each service was ready after the router started."
    action={<><State tone={live ? "warning" : "neutral"}>{live ? "Starting now" : "Finished"}</State><PageLink to="logs">Start-up history</PageLink></>}>
    {unavailable ? <p className="hz-empty">Start-up readings are unavailable.</p> : rows.length === 0 ? <p className="hz-empty">Waiting for the first start-up capture.</p>
      : <ol className="hz-boot" aria-live="polite">{rows.map(row => <li key={row.label} className={`is-${row.state}`}>
        <strong>{row.label}</strong><small>{row.detail}</small>
        <progress max={longest} value={row.seconds ?? (row.state === "active" ? undefined : 0)} aria-label={`${row.label}, time to ready`} />
        <b>{row.seconds !== undefined ? seconds(row.seconds) : row.state === "active" ? "Waiting" : "Not reached"}</b></li>)}</ol>}
  </Section>;
}
