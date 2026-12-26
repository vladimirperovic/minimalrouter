import { useState } from "react";
import { EventLog, SaveLog, useEventLog } from "../components/EventLog";
import { startSeconds, startState, StartUps, useStarts } from "../components/StartUps";
import { ago, count, duration, moment } from "../horizon/format";
import { useRouter } from "../horizon/router";
import { PageScene } from "../horizon/Scene";
import { PageIndex, Reading, State } from "../horizon/ui";
import { eventText } from "../lib/events";
import { bootStatus, type AuditPage } from "../lib/logs";
import { useResource } from "../lib/useResource";

const isPage = (value: unknown): value is AuditPage => Array.isArray((value as AuditPage | null)?.events);

export default function Logs() {
  const { runtime } = useRouter();
  const [paused, setPaused] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const log = useEventLog(paused, refresh), starts = useStarts(paused, refresh, runtime?.storage);
  const reload = () => { log.newest(); setRefresh(value => value + 1); };
  const latest = starts.boots?.[0], [text, tone] = latest ? startState(latest) : [starts.error ? "Last start unknown" : "Reading the last start", "neutral" as const];
  // The whole log, whatever the list below is filtered by.
  const { data: whole, error } = useResource("/api/v1/audit/events?limit=1", isPage, { interval: 60_000, refresh: String(refresh), keep: true });
  const newest = whole?.events[0], unread = error ? "Unknown" : "Loading", changes = whole?.category_counts?.configuration;
  const good = starts.boots?.filter(boot => bootStatus(boot) === "ready").length;
  const up = runtime?.uptime_seconds ?? 0, days = Math.floor(up / 86_400);

  return <div id="logs">
    <PageScene tone={tone} lead={<p>What happened on the router, who did it, and how each start went.</p>} facts={<>
      <Reading label="Events kept" note="On the router, up to 5,000">{whole?.matching_count?.toLocaleString() ?? unread}</Reading>
      <Reading label="Latest event" note={newest && eventText(newest).name}>{newest ? ago(Date.parse(newest.timestamp) / 1000) : whole ? "None yet" : unread}</Reading>
      <Reading label="About settings" note="What was changed, and by whom">{changes === undefined ? unread : count(changes, "event")}</Reading>
      <Reading label="Starts that went well" note="The last five are kept">{starts.boots?.length ? `${good} of ${starts.boots.length}` : starts.error ? "Unknown" : "None kept"}</Reading>
    </>}>
      <State tone={tone}>{text}{latest && bootStatus(latest) === "ready" && latest.finished_seconds !== undefined && ` after ${startSeconds(latest.finished_seconds)}`}</State>
      {up > 0 ? <strong>{days > 0 ? days : duration(up)} <small>{days === 1 ? "day without a restart" : days > 0 ? "days without a restart" : "since the last start"}</small></strong> : <p className="hz-hostname">Running time unknown</p>}
      <p>{latest ? `Last start ${moment(Date.parse(latest.started_at))}` : ""}</p>
    </PageScene>
    <div className="hz-page">
      <PageIndex items={[["log-events", "Events"], ["log-starts", "Last starts"], ["log-save", "Save a copy"]]} />
      <EventLog log={log} paused={paused} setPaused={setPaused} onRefresh={reload} />
      <StartUps {...starts} storage={runtime?.storage} onRefresh={reload} />
      <SaveLog log={log} startup={starts.record} />
      <p className="hz-hint"><a href={`${import.meta.env.BASE_URL}help.html#logs`} target="_blank" rel="noreferrer">Help with the logs</a></p>
    </div>
  </div>;
}
