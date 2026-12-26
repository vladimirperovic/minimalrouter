import { monotonePath, monotoneReader, type PlotPoint } from "../lib/chartPath";

/** One measured stretch of time. `from` and `to` are fractions of the axis, 0 to 1. */
export type Stretch = { from: number; to: number; value: number | null };
export type Box = { left: number; right: number; bottom: number };

/** One measurement as a landscape: this local day in front, the day before behind it. */
export type Outline = {
  /** Local midnight to local midnight. */
  day: [start: number, end: number];
  near: Stretch[]; far: Stretch[];
  name: string;
  /** Read out together with today's values, but not drawn. */
  also?: { name: string; near: Stretch[] };
  /** A value in words, such as "42 Mbps". */
  say: (value: number) => string;
  /** Names the highest hour. Up to `quiet` there is nothing worth naming. */
  peak: string; quiet: number;
  /** One sentence that explains the picture. */
  caption: string;
};

const HOUR = 3_600_000;

type UsagePoint = { start: string; rx_bytes: number; tx_bytes: number; samples: number; observed_seconds: number };
export type DayHour = { start: number; end: number; from: number; to: number; rx: number; tx: number; down: number | null; up: number | null };

/** Local midnight before the given time, and the one after it. A day is not always 24 hours long. */
export function localDay(time: number, offset = 0): [number, number] {
  const start = new Date(time);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() + offset);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return [start.getTime(), end.getTime()];
}

/**
 * The router counts traffic in UTC hours. Place the hours that belong to one
 * local day on that day's axis. Hours without a reading stay empty.
 */
export function dayHours(points: UsagePoint[], [start, end]: [number, number], now: number): DayHour[] {
  const until = Math.min(end, now);
  const seen = new Set<number>();
  return points.flatMap(point => {
    const begins = Date.parse(point.start);
    if (!Number.isFinite(begins) || seen.has(begins)) return [];
    const from = Math.max(begins, start), to = Math.min(begins + HOUR, until);
    if (to <= from) return [];
    seen.add(begins);
    // An average over the time that was really watched keeps a part hour comparable.
    const rate = (bytes: number) => point.samples > 0 && point.observed_seconds > 0 ? bytes * 8 / point.observed_seconds / 1e6 : null;
    return [{ start: from, end: to, from: (from - start) / (end - start), to: (to - start) / (end - start),
      rx: point.rx_bytes, tx: point.tx_bytes, down: rate(point.rx_bytes), up: rate(point.tx_bytes) }];
  }).sort((a, b) => a.start - b.start);
}

/** Evenly spaced readings, such as a history that ends now. */
export function evenStretches(values: Array<number | null>): Stretch[] {
  return values.map((value, i) => ({ from: i / values.length, to: (i + 1) / values.length, value }));
}

/** This day so far on the axis of one day, and behind it the day before: all of it, or only the rest that completes the last 24 hours. */
export function lastDay(readings: Array<{ start: number; end: number; value: number | null }>, now: number, behind: "all" | "rest" = "all"): Pick<Outline, "day" | "near" | "far"> {
  const today = localDay(now), at = (now - today[0]) / (today[1] - today[0]);
  const place = ([start, end]: [number, number], from: number, to: number) => readings.flatMap(reading => {
    const left = Math.max(from, (reading.start - start) / (end - start)), right = Math.min(to, (reading.end - start) / (end - start));
    return right > left ? [{ from: left, to: right, value: reading.value }] : [];
  }).sort((a, b) => a.from - b.from);
  return { day: today, near: place(today, 0, at), far: place(localDay(now, -1), behind === "all" ? 0 : at, 1) };
}

/** Steps of so many hours keep an outline a mountain. Single hours turn into needles on a narrow screen. */
export const hoursPerStep = (width: number): number => Math.max(1, Math.ceil(40 * 24 / Math.max(1, width)));

/** Neighbouring readings as one average, weighted by the time they cover. A gap stays a gap. */
export function broader(series: Stretch[], hours: number): Stretch[] {
  const steps: Stretch[] = [];
  let step = -1;
  for (const item of series) {
    const last = steps.at(-1), own = Math.floor((item.from + item.to) / 2 * 24 / hours);
    if (last && own === step && last.value !== null && item.value !== null && item.from - last.to < 1e-6) {
      const before = last.to - last.from, added = item.to - item.from;
      last.value = (last.value * before + item.value * added) / (before + added);
      last.to = item.to;
    } else steps.push({ ...item });
    step = own;
  }
  return steps;
}

export type Ridge = { area: string; line: string };
type Measured = Stretch & { value: number };

/** Neighbouring readings that belong to one outline. A missing reading ends it. */
function runsOf(series: Stretch[]): Measured[][] {
  const runs: Measured[][] = [];
  let previous: Stretch | null = null;
  for (const item of series) {
    const { value } = item;
    if (value === null || !Number.isFinite(value) || value < 0) { previous = null; continue; }
    if (!previous || item.from - previous.to > 1e-6) runs.push([]);
    runs[runs.length - 1].push({ ...item, value });
    previous = item;
  }
  return runs;
}

/** An outline goes through the middle of every reading and reaches to both ends. */
const pointsOf = (run: Measured[]): PlotPoint[] => [
  { x: run[0].from, y: run[0].value },
  ...run.map(item => ({ x: (item.from + item.to) / 2, y: item.value })),
  { x: run[run.length - 1].to, y: run[run.length - 1].value },
];

/** The value of the drawn outline at any place of the axis, also between two readings. `null` where nothing was measured. */
export function outlineReader(series: Stretch[]): (at: number) => number | null {
  const parts = runsOf(series).map(run => ({ from: run[0].from, to: run[run.length - 1].to, read: monotoneReader(pointsOf(run)) }));
  return at => parts.find(({ from, to }) => at >= from - 1e-6 && at <= to + 1e-6)?.read(at) ?? null;
}

/**
 * Outlines of a measured series, standing on the waterline.
 * Nothing is drawn where nothing was measured.
 */
export function ridges(series: Stretch[], options: { width: number; base: number; height: number; peak: number }): Ridge[] {
  const { width, base, height, peak } = options;
  if (!(peak > 0)) return [];
  const runs = runsOf(series);
  const x = (position: number) => position * width;
  const y = (value: number) => base - value / peak * height;
  return runs.map((run, i) => {
    const first = run[0], last = run[run.length - 1];
    const points = pointsOf(run).map(point => ({ x: x(point.x), y: y(point.y) }));
    // Inside the day an outline starts and ends in a hillside instead of a wall. Gaps keep their hard edges.
    const slope = (value: number, inside: boolean) => { const run = Math.min(42, Math.abs(y(value) - base) * .5); return inside && run > 1 ? run : 0; };
    const start = x(first.from), end = x(last.to), top = y(last.value);
    const rise = slope(first.value, i === 0 && first.from > 0), fall = slope(last.value, i === runs.length - 1 && last.to < 1);
    const line = (rise ? `M${(start - rise).toFixed(1)},${base} C${(start - rise * .5).toFixed(1)},${base} ${(start - rise * .5).toFixed(1)},${y(first.value).toFixed(1)} ${monotonePath(points).slice(1)}` : monotonePath(points))
      + (fall ? ` C${(end + fall * .5).toFixed(1)},${top.toFixed(1)} ${(end + fall * .5).toFixed(1)},${base} ${(end + fall).toFixed(1)},${base}` : "");
    return { line, area: `${line} L${(end + fall).toFixed(1)},${base} L${(start - rise).toFixed(1)},${base} Z` };
  });
}

export function highest(series: Stretch[]): (Stretch & { value: number }) | null {
  let best: (Stretch & { value: number }) | null = null;
  for (const item of series) if (item.value !== null && (!best || item.value > best.value)) best = { ...item, value: item.value };
  return best;
}

/** Sky that stays free between the words and the mountains. */
const AIR = 34;

/** The tallest scale at which no outline touches the words above it. */
export function fitRidge(options: { series: Stretch[][]; boxes?: Box[]; width: number; base: number; limit: number; floor: number }): number {
  const { series, boxes = [], width, base, limit, floor } = options;
  const peak = Math.max(0, ...series.map(item => highest(item)?.value ?? 0));
  let ridge = limit;
  for (const { from, to, value } of series.flat()) {
    if (value === null || value <= 0) continue;
    for (const box of boxes) {
      if (to * width < box.left - 16 || from * width > box.right + 16) continue;
      ridge = Math.min(ridge, (base - box.bottom - AIR) * peak / value);
    }
  }
  return Math.max(floor, ridge);
}

/** Height of the outline over a stretch of the axis, as a share of the tallest value. */
export function outlineAt(series: Stretch[], from: number, to: number, peak: number): number {
  return peak > 0 ? Math.max(0, ...series.filter(item => item.to > from && item.from < to).map(item => (item.value ?? 0) / peak)) : 0;
}

/**
 * Where the disc stands. It crosses the sky once a day, low at both ends. It
 * passes under any text it would cover and always rises over `crest`, the
 * height of the outline in front of it: it carries the state, so it must show.
 */
export function discPosition(options: { at: number; width: number; base: number; top: number; radius: number; crest?: number; boxes?: Box[] }): { x: number; y: number } {
  const { at, width, base, top, radius, crest = 0, boxes = [] } = options;
  const x = Math.min(width - radius * 1.15, Math.max(radius * 1.15, at * width));
  const low = base - Math.max(radius * 1.15, crest + radius * .3);
  let y = Math.min(low, base - radius * 1.15 - Math.sin(Math.PI * Math.min(1, Math.max(0, at))) * Math.max(0, base - radius * 2.15 - top));
  for (const box of boxes) if (x + radius + 14 > box.left && x - radius - 14 < box.right) y = Math.max(y, box.bottom + radius + 14);
  return { x, y: Math.min(y, base - radius * 1.15) };
}
