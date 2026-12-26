import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";
import { axisFor, monotonePath, monotoneReader } from "../lib/chartPath";
import { usePlotWidth } from "../lib/usePlotWidth";
import { clock, finite, moment } from "./format";
import { Glide } from "./Glide";

export type Sample = { time: number; value: number | null; second?: number | null; below?: number;
  /** Something that went wrong at this moment, in a word or two. */
  alert?: string };
type Run = Array<{ x: number; y: number }>;

const TOP = 26, FOOT = 34, TIP = 212;

/**
 * Measured values over time, standing on the same waterline as the landscape.
 * `second` adds a line on the same scale; `below` hangs a reading of 0 to 100
 * percent under the waterline. Missing readings stay gaps.
 */
export function Profile({ samples, label, format, name, secondName, belowName, height = 250, span, empty, missing = "No answer", seconds }: {
  samples: Sample[]; label: string; format: (value: number) => string; height?: number;
  /** Names of the readings, for the legend and the tooltip. */
  name?: string; secondName?: string; belowName?: string;
  /** Shortest stretch of time to show, in milliseconds. */
  span: number; empty: string; missing?: string;
  /** Label the axis in seconds before now, or in seconds since a start, instead of clock time. */
  seconds?: "ago" | "since";
}) {
  const id = useId();
  const [box, width] = usePlotWidth<HTMLDivElement>(820);
  const [active, setActive] = useState<number | null>(null);
  const ordered = samples.filter(sample => Number.isFinite(sample.time)).sort((a, b) => a.time - b.time);
  const values = ordered.flatMap(sample => [sample.value, sample.second]).filter(finite);

  const depth = belowName ? 46 : 0, base = height - FOOT - depth;
  const legend = (secondName || belowName) && <p className="hz-legend"><span><i />{name}</span>{secondName && <span><i className="is-second" />{secondName}</span>}{belowName && <span><i className="is-below" />{belowName}</span>}{ordered.some(sample => sample.alert) && <span><i className="is-alert" />Outage or unstable link</span>}</p>;
  if (values.length === 0) return <div ref={box}><p className="hz-empty">{empty}</p></div>;

  const end = ordered[ordered.length - 1].time, start = Math.min(ordered[0].time, end - span), range = end - start;
  const { ceiling, ticks } = axisFor(Math.max(...values));
  const x = (time: number) => range > 0 ? (time - start) / range * width : width / 2;
  const y = (value: number) => base - value / ceiling * (base - TOP);
  // The unit stands once, at the top line. The lines below only repeat the number.
  const unit = (text: string) => text.replace(/^\S+/, ""), top = format(ticks[ticks.length - 1]);
  const tickText = (tick: number) => { const text = format(tick); return text === top || unit(text) !== unit(top) ? text : text.split(/\s/)[0]; };

  // More than twice the usual spacing without a sample means nobody was measuring.
  const spacing = ordered.slice(1).map((sample, i) => sample.time - ordered[i].time).sort((a, b) => a - b);
  const longest = (spacing[Math.floor((spacing.length - 1) / 2)] ?? 0) * 2.5;
  const runs = (read: (sample: Sample) => number | null | undefined) => {
    const parts: Run[] = [];
    let previous = -Infinity;
    for (const sample of ordered) {
      const value = read(sample);
      if (!finite(value)) { previous = -Infinity; continue; }
      if (sample.time - previous > longest) parts.push([]);
      parts[parts.length - 1].push({ x: x(sample.time), y: y(value) });
      previous = sample.time;
    }
    return parts;
  };

  const index = Math.min(active ?? ordered.length - 1, ordered.length - 1), selected = ordered[index];
  const read = (value: number | null | undefined) => finite(value) ? format(value) : missing;
  const long = end - start > 36 * 3_600_000;
  const stamp = (time: number) => seconds === "since" ? `+${Math.round(time / 1000)} s` : seconds ? time === end ? "Now" : `${Math.round((end - time) / 1000)} s ago` : long ? moment(time) : clock(time);
  const steps = width < 520 ? 2 : 4;
  const cursor = x(selected.time), tip = cursor + 16 + TIP > width ? Math.max(0, cursor - 16 - TIP) : cursor + 16;
  // The dot runs along the drawn line, from the latest reading to the chosen one.
  const outlines = runs(sample => sample.value), readers = outlines.map(run => ({ from: run[0].x - 1, to: run[run.length - 1].x + 1, read: monotoneReader(run) }));
  const lines: Array<[string, string, string]> = [[name ?? "", read(selected.value), ""],
    ...(secondName ? [[secondName, read(selected.second), "is-second"] as [string, string, string]] : []),
    ...(belowName ? [[belowName, finite(selected.below) ? `${selected.below.toFixed(1)}%` : "unknown", "is-below"] as [string, string, string]] : []),
    ...(selected.alert ? [["State", selected.alert, "is-alert"] as [string, string, string]] : [])];

  function follow(event: PointerEvent<HTMLDivElement>) {
    if (range <= 0) { setActive(0); return; }
    const time = start + (event.clientX - event.currentTarget.getBoundingClientRect().left) / width * range;
    setActive(ordered.reduce((best, sample, i) => Math.abs(sample.time - time) < Math.abs(ordered[best].time - time) ? i : best, 0));
  }
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const next = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, Home: 0, End: ordered.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.max(0, Math.min(ordered.length - 1, next)));
  }

  return <div className="hz-plot">{legend}<div ref={box} className="hz-profile" role="slider" tabIndex={0} aria-label={label}
    aria-valuemin={0} aria-valuemax={ordered.length - 1} aria-valuenow={index}
    aria-valuetext={`${stamp(selected.time)}: ${lines.map(([title, value]) => title ? `${title} ${value}` : value).join(", ")}`}
    onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)} onKeyDown={move}>
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
      <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={TOP} y2={base}><stop offset="0" className="hz-c-near-1" /><stop offset="1" className="hz-c-near-2" /></linearGradient></defs>
      {ticks.map(tick => <g key={tick}><line className="hz-grid" x1="0" x2={width} y1={y(tick)} y2={y(tick)} /><text className="hz-tick" x="0" y={y(tick) - 6}>{tickText(tick)}</text></g>)}
      {outlines.map((run, i) => run.length === 1 ? <circle key={i} className="hz-profile-dot" cx={run[0].x} cy={run[0].y} r="2.5" />
        : <g key={i}><path className="hz-profile-area" fill={`url(#${id})`} d={`${monotonePath(run)} L${run[run.length - 1].x},${base} L${run[0].x},${base} Z`} /><path className="hz-profile-line" d={monotonePath(run)} /></g>)}
      {secondName && runs(sample => sample.second).map((run, i) => run.length === 1 ? <circle key={i} className="hz-profile-dot is-second" cx={run[0].x} cy={run[0].y} r="2.5" />
        : <path key={i} className="hz-profile-line is-second" d={monotonePath(run)} />)}
      {ordered.map((sample, i) => sample.alert ? <line key={i} className="hz-profile-alert" x1={x(sample.time)} x2={x(sample.time)} y1={TOP - 10} y2={base} /> : null)}
      <line className="hz-waterline" x1="0" x2={width} y1={base} y2={base} />
      {belowName && ordered.map((sample, i) => finite(sample.below) && sample.below > 0
        ? <line key={i} className="hz-profile-drop" x1={x(sample.time)} x2={x(sample.time)} y1={base + 1} y2={base + 1 + Math.max(3, sample.below / 100 * (depth - 8))} /> : null)}
      {Array.from({ length: steps + 1 }, (_, i) => <text className="hz-tick" key={i} x={width * i / steps} y={height - 6}
        textAnchor={i === 0 ? "start" : i === steps ? "end" : "middle"}>{stamp(start + (end - start) * i / steps)}</text>)}
      <Glide to={{ at: cursor, tip }}>{({ at, tip }) => {
        const height = readers.find(part => at >= part.from && at <= part.to)?.read(at);
        return <>
          {active !== null && <line className="hz-cursor" x1={at} x2={at} y1={TOP - 14} y2={base + depth} />}
          {height !== undefined && <circle className="hz-profile-now" cx={Math.min(width - 6, at)} cy={height} r="5" />}
          {active !== null && <g className="hz-reading" transform={`translate(${tip},${TOP - 14})`}>
            <rect width={TIP} height={36 + lines.length * 22} rx="16" />
            <text className="hz-reading-title" x="16" y="25">{stamp(selected.time)}</text>
            {lines.map(([title, value, kind], i) => <g key={i} transform={`translate(16,${47 + i * 22})`}>
              {lines.length > 1 && <line className={`hz-key ${kind}`} x2="12" y1="-4.5" y2="-4.5" />}{title && <text x={lines.length > 1 ? 20 : 0}>{title}</text>}
              <text className="hz-reading-value" x={TIP - 32} textAnchor="end">{value}</text></g>)}
          </g>}
        </>;
      }}</Glide>
    </svg>
  </div></div>;
}
