import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { clock, hour as hourName } from "./format";
import { broader, discPosition, fitRidge, highest, hoursPerStep, localDay, outlineAt, outlineReader, ridges, type Outline, type Stretch } from "./landscape";
import { useGlide } from "./Glide";
import { placeOf } from "./places";
import { useRouter } from "./router";
import { PowerSwitch, type Power, type Tone } from "./ui";
import { useFrame, type Frame } from "./useFrame";

type Scale = { y: (value: number) => number; x: (at: number) => number; disc: { x: number; y: number } };
type LandscapeProps = {
  frame: Frame; ridge: number; radius: number; at: number;
  near?: Stretch[]; far?: Stretch[];
  /** Restarts the ring around the disc: once for every fresh reading. */
  beat?: number;
  children?: (scale: Scale) => ReactNode;
};

const none: Stretch[] = [];
/** Seen from the shore, a reflection is flatter than its mountain. */
const MIRROR = .46;

/** The same outline, drawn lower and lower, like on a map. The lines fade towards the water. */
function Contours({ lines, kind = "" }: { lines: string[][]; kind?: string }) {
  return <g className={`hz-contours ${kind}`}>{lines.map((paths, i) => paths.map((d, part) => <path key={`${i}-${part}`} d={d} strokeOpacity={(.54 - .4 * i / lines.length).toFixed(3)} />))}</g>;
}

export function Landscape({ frame, ridge, radius, at, near = none, far = none, beat, children }: LandscapeProps) {
  const id = useId();
  const { width, height, base, boxes } = frame;
  const drawing = useMemo(() => {
    // Both outlines share one scale, so heights can be compared. The waterline is zero.
    const peak = Math.max(0, ...[near, far].map(series => highest(series)?.value ?? 0));
    const shape = { width, base: 0, height: ridge, peak };
    const lines = Math.round(Math.min(17, Math.max(5, ridge / 12)));
    const contours = (series: Stretch[]) => Array.from({ length: lines }, (_, i) => ridges(series, { ...shape, height: ridge * (.945 - i * .92 / lines) }).map(({ line }) => line));
    return { peak, near: ridges(near, shape), far: ridges(far, shape), nearLines: contours(near), farLines: contours(far) };
  }, [near, far, width, ridge]);
  const reach = radius / Math.max(1, width);
  const crest = Math.max(...[near, far].map(series => outlineAt(series, at - reach, at + reach, drawing.peak))) * ridge;
  const disc = discPosition({ at, width, base, top: 84, radius, crest, boxes });
  const water = Math.max(0, height - base), depth = ridge * MIRROR;
  const every = (step: number) => (_: unknown, i: number) => i % step === 0;
  return <svg className="hz-landscape" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
    <defs>
      <linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="hz-c-sky-1" /><stop offset=".55" className="hz-c-sky-2" /><stop offset="1" className="hz-c-sky-3" /></linearGradient>
      <linearGradient id={`${id}f`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={-ridge} y2="0"><stop offset="0" className="hz-c-far-1" /><stop offset="1" className="hz-c-far-2" /></linearGradient>
      <linearGradient id={`${id}n`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={-ridge} y2="0"><stop offset="0" className="hz-c-near-1" /><stop offset="1" className="hz-c-near-2" /></linearGradient>
      <linearGradient id={`${id}w`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="hz-c-water-1" /><stop offset=".62" className="hz-c-water-2" /><stop offset="1" className="hz-c-shore" /></linearGradient>
      <radialGradient id={`${id}h`}><stop offset="0" className="hz-c-halo-1" /><stop offset=".45" className="hz-c-halo-2" /><stop offset="1" className="hz-c-halo-3" /></radialGradient>
      <linearGradient id={`${id}d`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" /><stop offset=".4" stopColor="#fff" stopOpacity=".56" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
      <mask id={`${id}m`} maskUnits="userSpaceOnUse" x="0" y="0" width={width} height={depth + 2}><rect width={width} height={depth + 2} fill={`url(#${id}d)`} /></mask>
    </defs>
    <rect width={width} height={base} fill={`url(#${id}s)`} />
    <g className="hz-disc" transform={`translate(${disc.x.toFixed(1)},${disc.y.toFixed(1)})`}>
      <circle className="hz-halo" r={radius * 4.1} fill={`url(#${id}h)`} />
      {beat !== undefined && <circle key={beat} className="hz-disc-ring" r={radius} />}
      <circle className="hz-disc-body" r={radius} />
    </g>
    <g transform={`translate(0,${base})`}>
      <g className="hz-rise">
        {drawing.far.map(({ area }, i) => <path key={i} d={area} fill={`url(#${id}f)`} />)}
        <Contours lines={drawing.farLines} kind="is-far" />
        {drawing.far.map(({ line }, i) => <path key={i} className="hz-far-edge" d={line} />)}
      </g>
      <g className="hz-rise is-near">
        {drawing.near.map(({ area, line }, i) => <g key={i}><path className="hz-shade is-wide" d={line} /><path className="hz-shade" d={line} /><path d={area} fill={`url(#${id}n)`} /></g>)}
        <Contours lines={drawing.nearLines} />
        {drawing.near.map(({ line }, i) => <path key={i} className="hz-crest" d={line} />)}
      </g>
      <rect width={width} height={water} fill={`url(#${id}w)`} />
      {drawing.peak > 0 && <g mask={`url(#${id}m)`}><g className="hz-rise"><g className="hz-mirror" transform={`scale(1,${-MIRROR})`}>
        {drawing.far.map(({ area }, i) => <path key={i} className="is-far" d={area} />)}
        <Contours lines={drawing.farLines.filter(every(2))} />
        {drawing.near.map(({ area }, i) => <path key={i} className="is-near" d={area} />)}
        <Contours lines={drawing.nearLines.filter(every(2))} />
      </g></g></g>}
      <line className="hz-waterline" x2={width} />
    </g>
    {children?.({ y: value => base - (drawing.peak > 0 ? value / drawing.peak * ridge : 0), x: position => position * width, disc })}
  </svg>;
}

type Reading = { at: number; title: string; value: number | null; far: boolean; lines: Array<[name: string, value: string, kind?: string]> };
type Series = Pick<Outline, "near" | "far">;

/** What the pointer reads: every step of today, and right of the present moment those of yesterday. */
function readingsOf({ day: [start, end], name, also, say }: Outline, { near, far }: Series, besides: Stretch[]): Reading[] {
  const [earlier, later] = localDay(start, -1);
  const now = (position: number) => clock(start + position * (end - start)), then = (position: number) => clock(earlier + position * (later - earlier));
  const told = (value: number | null | undefined) => typeof value === "number" ? say(value) : "Not measured";
  const beside = (series: Stretch[], { from }: Stretch) => series.find(item => Math.abs(item.from - from) < 1e-6)?.value;
  const middle = ({ from, to }: Stretch) => (from + to) / 2, reached = near.at(-1)?.from ?? -1;
  return [
    ...near.map((item, i): Reading => {
      const before = beside(far, item);
      return { at: middle(item), value: item.value, far: false, title: `${now(item.from)} to ${i === near.length - 1 ? "now" : now(item.to)}`,
        lines: [[name, told(item.value)], ...(also ? [[also.name, told(beside(besides, item)), "is-plain"] as [string, string, string]] : []), ...(typeof before === "number" ? [["Yesterday", say(before), "is-far"] as [string, string, string]] : [])] };
    }),
    ...far.filter(item => item.from > reached + 1e-6 && item.value !== null).map((item): Reading => ({
      at: middle(item), value: item.value, far: true, title: `Yesterday, ${then(item.from)} to ${then(item.to)}`, lines: [[name, told(item.value), "is-far"]],
    })),
  ];
}

/** The reading under the pointer. Its mark travels along the outline and settles on the step it reads. */
function Mark({ reading, outlines, width, base, ridge, y }: {
  reading: Reading; outlines: { near: (at: number) => number | null; far: (at: number) => number | null; reached: number };
  width: number; base: number; ridge: number; y: (value: number) => number;
}) {
  const wide = 236, x = reading.at * width;
  const { at, far, tip } = useGlide({ at: x, far: reading.far ? 1 : 0, tip: Math.max(8, x + 18 + wide > width ? x - 18 - wide : x + 18) }, .05);
  // Left of the present moment it runs on today's mountains, right of it on yesterday's.
  const front = outlines.near(Math.min(at / width, outlines.reached)), behind = outlines.far(at / width);
  const height = front === null ? behind : behind === null ? front : front + (behind - front) * far;
  return <>
    <line x1={at} x2={at} y1={base - ridge - 22} y2={base + 9} />
    {height !== null && <circle className={reading.value === null ? "is-away" : ""} cx={at} cy={y(height)} r="5.5" />}
    <g transform={`translate(${tip},${Math.max(8, base - ridge - 30)})`}>
      <rect width={wide} height={36 + reading.lines.length * 22} rx="16" />
      <text className="hz-reading-title" x="18" y="26">{reading.title}</text>
      {reading.lines.map(([name, value, mark], i) => <g key={name} transform={`translate(18,${49 + i * 22})`}>
        <line className={`hz-key ${mark ?? ""}`} x1="0" x2="12" y1="-4.5" y2="-4.5" /><text x="20">{name}</text><text className="hz-reading-value" x={wide - 36} textAnchor="end">{value}</text>
      </g>)}
    </g>
  </>;
}

/** The share of this local day that has passed. The disc crosses the sky with it. */
function useTimeOfDay(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [start, end] = localDay(now);
  return (now - start) / (end - start);
}

// Pages that show the same measurement share one landscape. It rises once and then stands still while the words change.
let standing = "";

/** Words in the sky, one day as mountains, facts in the water. */
function DayScene({ kind, label, tone, outline, beat, reader, words, children }: {
  kind: "is-home" | "is-page"; label: string; tone: Tone; outline: Outline | null; beat?: number;
  /** Names the reading for the keyboard and for screen readers. Elsewhere the page has its own chart with the same numbers. */
  reader?: string;
  words: ReactNode; children?: ReactNode;
}) {
  const [host, frame] = useFrame<HTMLElement>();
  const [active, setActive] = useState<number | null>(null);
  // Every visit of the pointer starts where it enters, and the last reading fades out in its place.
  const [visit, setVisit] = useState(0), left = useRef<Reading | null>(null);
  const at = useTimeOfDay();
  const { width, height, base, margin, boxes } = frame;
  const compact = width < 760, edge = Math.min(48, margin), radius = compact ? 30 : 46, hours = hoursPerStep(width);
  const { near, far, readings, outlines } = useMemo(() => {
    const series = { near: broader(outline?.near ?? none, hours), far: broader(outline?.far ?? none, hours) };
    return { ...series, readings: outline ? readingsOf(outline, series, broader(outline.also?.near ?? none, hours)) : [],
      outlines: { near: outlineReader(series.near), far: outlineReader(series.far), reached: series.near.at(-1)?.to ?? 0 } };
  }, [outline, hours]);
  const ridge = fitRidge({ series: [near, far], boxes, width, base, limit: height * .32, floor: 44 });
  const present = Math.max(0, near.length - 1);
  const index = active === null || readings.length === 0 ? null : Math.min(active, readings.length - 1);
  const current = index === null ? null : readings[index], spoken = current ?? readings.at(present);
  if (current) left.current = current;
  const measured = [...near, ...far].some(({ value }) => value !== null && value > 0);
  const [rising] = useState(() => standing !== outline?.name);
  useEffect(() => { if (measured && outline) standing = outline.name; }, [measured, outline]);

  // A name only for a real mountain, not for a ripple.
  const top = highest(near), tallest = Math.max(...[near, far].map(series => highest(series)?.value ?? 0));
  const summit = outline && top && top.value > outline.quiet && top.value / tallest * ridge > 26
    ? { at: (top.from + top.to) / 2, value: top.value, label: `${hours > 1 ? "Highest average" : outline.peak}, ${outline.say(top.value)}` } : null;
  const [start, end] = outline?.day ?? localDay(Date.now());
  const marks = [0, 6, 12, 18].map(hour => { const time = new Date(start).setHours(hour); return { hour, at: (time - start) / (end - start), label: hourName(time) }; });

  function read(next: number) {
    if (active === null) setVisit(visit + 1);
    setActive(next);
  }
  function follow(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect(), position = (event.clientX - bounds.left) / bounds.width;
    read(readings.reduce((best, reading, i) => Math.abs(reading.at - position) < Math.abs(readings[best].at - position) ? i : best, 0));
  }
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const from = index ?? present;
    const next = { ArrowLeft: from - 1, ArrowDown: from - 1, ArrowRight: from + 1, ArrowUp: from + 1, Home: 0, End: readings.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    read(Math.max(0, Math.min(readings.length - 1, next)));
  }

  return <section ref={host} className={`hz-scene ${kind} is-${tone} ${rising ? "" : "is-standing"}`} aria-label={label}>
    <Landscape frame={frame} ridge={ridge} radius={radius} at={at} near={near} far={far} beat={beat}>
      {({ x, y, disc }) => {
        const line = base + 26, now = x(at);
        const peak = summit ? y(summit.value) : 0, place = summit ? x(summit.at) : 0;
        // The label stands beside the summit, where neither the words nor the disc are in its way.
        const free = (from: number, to: number) => from > 8 && to < width - 8
          && !(Math.abs(disc.y - peak) < radius + 24 && to > disc.x - radius - 8 && from < disc.x + radius + 8)
          && !boxes.some(box => to > box.left && from < box.right && peak - 26 < box.bottom);
        const side = summit ? [-1, 1].find(way => way < 0 ? free(place - 206, place - 14) : free(place + 14, place + 206)) : undefined;
        return <>
          {marks.filter(mark => Math.abs(x(mark.at) - now) > (compact ? 44 : 64)).map(mark => <text key={mark.hour} className="hz-hour" x={mark.hour === 0 ? edge : x(mark.at)} y={line}
            textAnchor={mark.hour === 0 ? "start" : "middle"}>{mark.label}</text>)}
          <line className="hz-now" x1={now} x2={now} y1={base - 5} y2={line - 16} />
          <text className="hz-hour is-now" x={Math.min(width - 34, Math.max(34, now))} y={line} textAnchor="middle">Now</text>
          {summit && side && <g className={`hz-summit ${current ? "is-away" : ""}`}><circle cx={place} cy={peak} r="3.5" /><text x={place + side * 14} y={peak - 5} textAnchor={side < 0 ? "end" : "start"}>{summit.label}</text></g>}
          {(current ?? left.current) && <g key={visit} className={`hz-reading ${current ? "" : "is-away"}`}><Mark reading={current ?? left.current!} outlines={outlines} width={width} base={base} ridge={ridge} y={y} /></g>}
        </>;
      }}
    </Landscape>
    <div className="hz-scene-text">{words}</div>
    <div className="hz-water" data-water="">
      {readings.length > 0 && <div className="hz-reader" onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setActive(null)}
        {...(reader ? { role: "slider", tabIndex: 0, "aria-label": reader, "aria-valuemin": 0, "aria-valuemax": readings.length - 1, "aria-valuenow": index ?? present,
          "aria-valuetext": spoken && `${spoken.title}. ${spoken.lines.map(([name, value]) => `${name}: ${value}`).join(", ")}`, onBlur: () => setActive(null), onKeyDown: move } : { "aria-hidden": true })} />}
      {children}
      {measured && outline && <p className="hz-caption">{outline.caption}</p>}
    </div>
  </section>;
}

/** The Overview: the state in one word, with the live speed beside it. */
export function HomeScene({ tone, beat, heading, aside, children }: { tone: Tone; beat?: number; heading: ReactNode; aside: ReactNode; children: ReactNode }) {
  const { traffic } = useRouter();
  return <DayScene kind="is-home" label="Connection status" tone={tone} outline={traffic} beat={beat} reader="Traffic today, hour by hour" words={<>
    <div className="hz-status" data-avoid="">{heading}</div>
    <div className="hz-live" data-avoid="">{aside}</div>
  </>}>{children}</DayScene>;
}

/** Every other page: its name in one line with its neighbours, its state beside it and its facts in the water. */
export function PageScene({ tone = "good", outline, facts, lead, power, children }: {
  tone?: Tone;
  /** The page's own measurement, `null` until it is read. Pages without one show the traffic. */
  outline?: Outline | null;
  /** Up to five readings. */
  facts?: ReactNode;
  /** The main switch of the page, beside the state it changes. */
  power?: Power & { note?: ReactNode };
  lead: ReactNode; children?: ReactNode;
}) {
  const powerNote = useId();
  const { active, go, traffic, badges, lastRefresh } = useRouter();
  const place = placeOf(active);
  return <DayScene kind="is-page" label={place.label} tone={tone} outline={outline === undefined ? traffic : outline} beat={lastRefresh?.getTime()} words={<>
    <div className="hz-page-head">
      <nav className="hz-title" aria-label={`${place.label} pages`}>
        <h1 id="dashboard-title" tabIndex={-1} data-avoid="">{place.pages.find(([id]) => id === active)?.[1]}</h1>
        {place.pages.filter(([id]) => id !== active).map(([id, label]) => <a key={id} href={`#${id}`} data-avoid="" onClick={event => { if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return; event.preventDefault(); go(id); }}>{label}{badges[id] ? <b className="hz-badge" aria-label={`${badges[id]} new alerts`}>{badges[id] > 99 ? "99+" : badges[id]}</b> : null}</a>)}</nav>
      <div className="hz-lead" data-avoid="">{lead}</div>
    </div>
    {children && <div className="hz-scene-side" data-avoid="">{children}
      {power && <><label className="hz-power"><span>{power.label}</span><PowerSwitch {...power} describedBy={power.note ? powerNote : undefined} /></label>{power.note && <p id={powerNote} className="hz-power-note">{power.note}</p>}</>}</div>}
  </>}>{facts && <dl className="hz-facts" aria-label="At a glance">{facts}</dl>}</DayScene>;
}
