import { useCallback, useEffect, useState } from "react";
import type { StorageStatus } from "../api-types";
import { count, day, duration, moment } from "../horizon/format";
import { Profile } from "../horizon/Profile";
import { Notice, Reading, Readings, Section, State, type Tone } from "../horizon/ui";
import { apiFetch } from "../lib/api";
import { bootStatus, startRows, type Boot, type StartupDiagnostics } from "../lib/logs";
import { useVisiblePolling } from "../lib/useVisiblePolling";

const states: Record<string, [text: string, tone: Tone]> = {
  ready: ["Everything was ready", "good"], capturing: ["Starting now", "warning"], timeout: ["Not everything came up within 10 minutes", "warning"],
  interrupted: ["The recording was cut off", "warning"], unknown: ["Finished, the result was not recorded", "neutral"],
};
export const startState = (boot: Boot) => states[bootStatus(boot)];
export const startSeconds = (seconds: number) => seconds < 60 ? `${Number(seconds.toFixed(1))} s` : duration(seconds);

/** The last five starts, and the measurements of the chosen one. */
export function useStarts(paused: boolean, refresh: number, storage: StorageStatus | undefined) {
  const [boots, setBoots] = useState<Boot[] | null>(null);
  const [wanted, setWanted] = useState("");
  const [detail, setDetail] = useState<Boot | null>(null);
  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [at, setAt] = useState<string | null>(null);
  // A start that is no longer kept gives its place to the latest one.
  const boot = boots?.find(item => item.id === wanted) ?? boots?.[0], id = boot?.id ?? "", capturing = boot ? bootStatus(boot) === "capturing" : false;

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/startup/boots", { signal, cache: "no-store" });
      if (!response.ok) throw new Error(`The router did not answer (${response.status}).`);
      const { boots: next } = await response.json() as { boots?: Boot[] };
      if (!Array.isArray(next)) throw new Error("The router did not send a complete answer.");
      if (signal.aborted) return;
      setBoots(next); setError(""); setAt(new Date().toISOString());
      return paused ? 0 : next.some(item => bootStatus(item) === "capturing") ? 15_000 : 60_000;
    } catch (cause) { if (!signal.aborted) setError(cause instanceof Error ? cause.message : "The router did not answer."); }
  }, [paused]);
  useVisiblePolling(load, paused ? 0 : 15_000, true, String(refresh));

  const loadDetail = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch(`/api/v1/startup/boots/${encodeURIComponent(id)}`, { signal, cache: "no-store" });
      if (!response.ok) throw new Error(`The router did not answer (${response.status}).`);
      const body = await response.json() as { boot?: Boot; status?: string };
      if (body.boot?.id !== id) throw new Error("The router did not send a complete answer.");
      if (!signal.aborted) { setDetail({ ...body.boot, status: body.status }); setDetailError(""); }
    } catch (cause) { if (!signal.aborted) { setDetail(null); setDetailError(cause instanceof Error ? cause.message : "The router did not answer."); } }
  }, [id]);
  useVisiblePolling(loadDetail, !paused && capturing ? 15_000 : 0, id !== "", String(refresh));
  const measured = detail?.id === id ? detail : null;

  const [record, setRecord] = useState<StartupDiagnostics | null>(null);
  useEffect(() => {
    setRecord({ summaries: boots ?? [], selected_boot: measured, selected_boot_id: id || null, samples_state: !id ? "none" : detailError ? "unavailable" : measured ? "ready" : "loading",
      storage_now: storage ?? null, collected_at: at, errors: [error, detailError, storage ? "" : "The state of the disk is not known"].filter(Boolean) });
  }, [boots, measured, id, storage, at, error, detailError]);

  return { boots, boot, measured, error, detailError, choose: setWanted, record };
}
type Starts = ReturnType<typeof useStarts>;

export function StartUps({ boots, boot, measured, error, detailError, choose, storage, onRefresh }: Starts & { storage?: StorageStatus; onRefresh: () => void }) {
  const samples = measured?.samples ?? [], last = boot?.last_sample ?? samples.at(-1), rows = boot ? startRows(boot, undefined, true) : [];
  const [text, tone] = boot ? startState(boot) : ["", "neutral" as Tone], longest = Math.max(1, ...rows.map(row => row.seconds ?? 0));
  // An unfinished start ran to the end of the recording. It must not make the others look like nothing.
  const slowest = Math.max(1, ...(boots ?? []).filter(item => bootStatus(item) === "ready").map(item => item.finished_seconds ?? 0));
  const memory = (sample: { memory_used_mb: number; memory_total_mb: number }) => sample.memory_total_mb > 0 ? sample.memory_used_mb / sample.memory_total_mb * 100 : null;
  const retry = <button type="button" className="button secondary small" onClick={onRefresh}>Try again</button>;

  return <Section icon="power" id="log-starts" title="Last starts" lead={<><p>The router writes down its last five starts, so that a slow one can be compared with the others.</p><p>It stops when every service is there, or after 10 minutes.</p></>}>
    {error && <Notice tone="bad" title="The starts could not be read" action={retry}>{error}{boots ? " You see the last answer." : ""}</Notice>}
    {!boots ? !error && <p className="hz-empty" role="status">Reading the starts.</p> : !boot ? <p className="hz-empty">No start has been recorded yet.</p> : <>
      <div className="hz-starts" role="group" aria-label="Start to look at">{boots.map((item, i) => {
        const status = bootStatus(item), done = status === "ready" && item.finished_seconds !== undefined;
        return <button key={item.id} type="button" aria-pressed={item.id === boot.id} onClick={() => choose(item.id)}>
          <strong>{i === 0 ? "Latest" : day(Date.parse(item.started_at))}</strong><small>{i === 0 ? moment(Date.parse(item.started_at)) : new Date(item.started_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</small>
          <progress max={slowest} value={done ? item.finished_seconds : status === "capturing" ? undefined : slowest} className={done || status === "capturing" ? undefined : "is-warning"} aria-hidden="true" />
          <b>{done ? startSeconds(item.finished_seconds!) : status === "capturing" ? "Starting" : status === "timeout" ? "Incomplete" : status === "interrupted" ? "Cut off" : "Unknown"}</b></button>;
      })}</div>
      <div className="hz-subhead"><h3>{moment(Date.parse(boot.started_at))}</h3><State tone={tone}>{text}</State></div>
      <ol className="hz-boot" aria-label="What was ready and when">{rows.map((row, i) => <li key={`${row.label}-${i}`} className={`is-${row.state}`}>
        <strong>{row.label}</strong><small>{row.detail}</small>
        <progress max={longest} value={row.seconds ?? (row.state === "active" ? undefined : 0)} aria-label={`${row.label}, time to ready`} />
        <b>{row.seconds === undefined ? row.state === "active" ? "Waiting" : "Not reached" : row.seconds === 0 ? "Start" : startSeconds(row.seconds)}</b></li>)}</ol>
      {detailError ? <Notice tone="bad" title="The measurements of this start could not be read" action={retry}>{detailError}</Notice>
        : !measured ? <p className="hz-empty" role="status">Reading the measurements.</p>
        : <Profile key={boot.id} label="Load during the start" name="Processor" secondName="Memory" height={250} seconds="since" missing="Not measured" format={value => `${Number(value.toFixed(1))}%`}
          span={(samples.at(-1)?.offset_seconds ?? 1) * 1000} samples={samples.map(sample => ({ time: sample.offset_seconds * 1000, value: sample.cpu_percent, second: memory(sample) }))} empty="Nothing was measured during this start." />}
      <Readings label="Load during the start">
        <Reading label="Highest processor load" note={samples.length ? count(samples.length, "measurement") : undefined}>{samples.length ? `${Math.max(...samples.map(sample => sample.cpu_percent)).toFixed(1)}%` : "Unknown"}</Reading>
        <Reading label="Memory at the end" note={last && last.memory_total_mb > 0 ? `Of ${last.memory_total_mb.toFixed(0)} MB` : undefined}>{last && last.memory_total_mb > 0 ? `${last.memory_used_mb.toFixed(0)} MB` : "Unknown"}</Reading>
        <Reading label="Disk now" note={storage?.available ? "In use" : "The router did not say"}>{storage?.available ? `${storage.usage_percent.toFixed(1)}%` : "Unknown"}</Reading>
      </Readings></>}
  </Section>;
}
