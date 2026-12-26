import { useCallback, useState } from "react";
import type { TrafficInsights } from "../api-types";
import { apiFetch } from "../lib/api";
import { useVisiblePolling } from "../lib/useVisiblePolling";
import { mbps } from "./format";
import { dayHours, localDay, type DayHour, type Outline } from "./landscape";

export type TrafficDay = { now: number; start: number; end: number; today: DayHour[]; yesterday: DayHour[]; usage: TrafficInsights };

async function read(period: string, signal: AbortSignal): Promise<TrafficInsights> {
  const response = await apiFetch(`/api/v1/accounting/insights?period=${period}`, { signal });
  if (!response.ok) throw new Error("Traffic history unavailable");
  const body = await response.json() as TrafficInsights;
  if (!body || body.available !== true || !Array.isArray(body.points) || !Array.isArray(body.devices)
    || !body.points.every(point => point && Number.isFinite(point.samples) && Number.isFinite(point.rx_bytes) && Number.isFinite(point.tx_bytes))
    || !body.devices.every(device => device && typeof device.address === "string" && Number.isFinite(device.total_bytes))) throw new Error("Traffic history unavailable");
  return body;
}

/** Measured traffic for this local day and the one before, hour by hour. */
export function useTrafficDay(enabled: boolean) {
  const [day, setDay] = useState<TrafficDay | null>(null);
  const [failed, setFailed] = useState(false);
  // A new recording period must never redisplay the previous one.
  if (!enabled && day) setDay(null);
  if (!enabled && failed) setFailed(false);
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const [usage, before] = await Promise.all([read("today", signal), read("yesterday", signal)]);
      if (signal.aborted) return;
      const now = Date.now(), range = localDay(now), points = [...before.points, ...usage.points];
      setDay({ now, start: range[0], end: range[1], usage, today: dayHours(points, range, now), yesterday: dayHours(points, localDay(now, -1), now) });
      setFailed(false);
    } catch {
      if (!signal.aborted) { setDay(null); setFailed(true); }
    }
  }, []);
  useVisiblePolling(load, 60_000, enabled);
  return { day: enabled ? day : null, failed: enabled && failed };
}

/** The landscape of the Overview and of every page without a measurement of its own. */
export function trafficOutline({ start, end, today, yesterday }: TrafficDay): Outline {
  const series = (hours: DayHour[], value: (hour: DayHour) => number | null) => hours.map(hour => ({ from: hour.from, to: hour.to, value: value(hour) }));
  return {
    day: [start, end], near: series(today, hour => hour.down), far: series(yesterday, hour => hour.down),
    name: "Download", also: { name: "Upload", near: series(today, hour => hour.up) }, say: value => `${mbps(value)} Mbps`, peak: "Busiest hour", quiet: .1,
    caption: "The mountains show the download of today, with yesterday behind them.",
  };
}
