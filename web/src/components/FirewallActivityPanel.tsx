import { useState } from "react";
import { Dialog } from "../horizon/Dialog";
import { moment } from "../horizon/format";
import { Profile } from "../horizon/Profile";
import { Choice, Notice, Setting } from "../horizon/ui";

export type FirewallActivity = {
  available: boolean; collected_at: string | null; allowed: number; blocked: number;
  points: Array<{ start: string; allowed: number; blocked: number; samples: number }>;
};
type Metric = "blocked" | "allowed";
const metrics = [["blocked", "Blocked"], ["allowed", "Allowed"]] as const;

export const validActivity = (value: unknown): value is FirewallActivity => Array.isArray((value as FirewallActivity | null)?.points);
export const packets = (amount: number) => new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: amount < 10_000 ? 0 : 1 }).format(amount);

/** What came through and what did not. Two very different amounts, so each gets its own chart. */
function ActivityWindow({ activity, error, onClose }: { activity: FirewallActivity | null; error: string; onClose: () => void }) {
  const [metric, setMetric] = useState<Metric>("blocked");
  const name = metric === "blocked" ? "Blocked" : "Allowed";
  return <Dialog wide icon="pulse" title="Packets in the last 24 hours" lead="Most of what is stopped is ordinary noise of the Internet, not an attack." onClose={onClose}><div className="hz-dialog-body">
    <Choice label="Packets to show" value={metric} onChange={setMetric} items={metrics} />
    {error && <Notice tone="warning">Firewall activity is unavailable right now. {error}</Notice>}
    {activity && !activity.available && <Notice tone="warning">Counting is delayed. Last reading: {activity.collected_at ? moment(new Date(activity.collected_at)) : "unknown"}.</Notice>}
    {activity ? <Profile key={metric} height={290} label={`${name} packets, last 24 hours`} name={name} span={24 * 3_600_000}
      samples={activity.points.map(point => ({ time: Date.parse(point.start), value: point.samples > 0 ? point[metric] : null }))}
      format={packets} missing="Not measured" empty="Nothing measured yet. The first half hour needs two rounds of counting." />
      : !error && <p className="hz-empty" role="status">Loading firewall activity.</p>}
  </div></Dialog>;
}

export default function FirewallActivitySetting({ activity, error }: { activity: FirewallActivity | null; error: string }) {
  const [open, setOpen] = useState(false);
  const observed = activity?.points.some(point => point.samples > 0);
  return <>
    <Setting id="firewall-activity" icon="pulse" title="Packets in 24 hours" action="Show" onOpen={() => setOpen(true)}
      value={observed ? <>{packets(activity!.blocked)} <small>blocked</small></> : error ? "Unavailable" : activity ? "Nothing measured yet" : "Loading"}>{observed && `${packets(activity!.allowed)} allowed`}</Setting>
    {open && <ActivityWindow activity={activity} error={error} onClose={() => setOpen(false)} />}
  </>;
}
