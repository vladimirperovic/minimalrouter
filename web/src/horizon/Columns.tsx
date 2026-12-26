import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";
import { axisFor } from "../lib/chartPath";
import { usePlotWidth } from "../lib/usePlotWidth";
import { finite } from "./format";
import { Glide } from "./Glide";

export type Column = {
  /** Under the column, and as the heading of its tooltip. */
  label: string; title: string;
  above: number | null; below?: number | null;
};

const TOP = 26, FOOT = 34, TIP = 212, SCALE = 44;

/** A bar with a rounded end, standing on the waterline or hanging from it. */
function bar(x: number, width: number, base: number, end: number): string {
  const radius = Math.min(4, width / 2, Math.abs(end - base)), turn = end < base ? radius : -radius;
  return `M${x},${base} V${end + turn} Q${x},${end} ${x + radius},${end} H${x + width - radius} Q${x + width},${end} ${x + width},${end + turn} V${base} Z`;
}

/** Amounts per hour, day or month. What comes in stands on the waterline, what goes out hangs below it, both on one scale. */
export function Columns({ columns, label, names, format, unit = value => [value, 1], height = 290, empty }: {
  columns: Column[]; label: string; names: [above: string, below?: string]; height?: number; empty: string;
  format: (value: number) => string;
  /** The peak in the unit in which it is read, and the size of that unit, so that the grid lines get round numbers. */
  unit?: (value: number) => [value: number, size: number];
}) {
  const id = useId();
  const [box, width] = usePlotWidth<HTMLDivElement>(1200);
  const [active, setActive] = useState<number | null>(null);
  const above = Math.max(0, ...columns.map(column => column.above ?? 0)), below = Math.max(0, ...columns.map(column => column.below ?? 0));
  if (above + below === 0) return <div ref={box}><p className="hz-empty">{empty}</p></div>;

  const [peak, size] = unit(above), axis = axisFor(peak), ceiling = axis.ceiling * size;
  const scale = (height - TOP - FOOT) / (ceiling + below), base = TOP + ceiling * scale, floor = base + below * scale;
  const slot = (width - SCALE) / columns.length, wide = Math.min(48, Math.max(2, slot - Math.max(2, slot * .28))), from = (index: number) => SCALE + slot * index, left = (index: number) => from(index) + (slot - wide) / 2;
  const index = Math.min(active ?? columns.length - 1, columns.length - 1), selected = columns[index], centre = from(index) + slot / 2;
  const step = Math.ceil(columns.length / Math.max(1, Math.floor((width - SCALE) / 74)));
  const read = (value: number | null | undefined) => finite(value) ? format(value) : "No reading";
  const lines: Array<[string, string, string]> = [[names[0], read(selected.above), "is-bar"], ...(names[1] ? [[names[1], read(selected.below), "is-second"] as [string, string, string]] : [])];
  const tip = centre + slot / 2 + 8 + TIP > width ? Math.max(0, centre - slot / 2 - 8 - TIP) : centre + slot / 2 + 8;

  const follow = (event: PointerEvent<HTMLDivElement>) => setActive(Math.max(0, Math.min(columns.length - 1, Math.floor((event.clientX - event.currentTarget.getBoundingClientRect().left - SCALE) / slot))));
  function move(event: KeyboardEvent<HTMLDivElement>) {
    const next = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, Home: 0, End: columns.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setActive(Math.max(0, Math.min(columns.length - 1, next)));
  }

  return <div className="hz-plot">{names[1] && <p className="hz-legend"><span><i className="is-bar" />{names[0]}</span><span><i className="is-bar is-second" />{names[1]}</span></p>}
    <div ref={box} className="hz-profile hz-columns" role="slider" tabIndex={0} aria-label={label} aria-valuemin={0} aria-valuemax={columns.length - 1} aria-valuenow={index}
      aria-valuetext={`${selected.title}: ${lines.map(([name, value]) => `${name} ${value}`).join(", ")}`}
      onPointerMove={follow} onPointerDown={follow} onPointerLeave={() => setActive(null)} onBlur={() => setActive(null)} onKeyDown={move}>
      <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} aria-hidden="true">
        <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={TOP} y2={base}><stop offset="0" className="hz-c-bar" /><stop offset="1" className="hz-c-bar-foot" /></linearGradient></defs>
        {active !== null && <Glide to={{ x: from(index) }}>{({ x }) => <rect className="hz-column-hover" x={x} y={TOP - 14} width={slot} height={floor - TOP + 20} rx="8" />}</Glide>}
        {axis.ticks.map((tick, i) => <g key={tick}><line className="hz-grid" x2={width} y1={base - tick * size * scale} y2={base - tick * size * scale} />
          <text className="hz-tick" y={base - tick * size * scale - 6}>{i === axis.ticks.length - 1 ? format(tick * size) : tick.toLocaleString()}</text></g>)}
        {columns.map((column, i) => <g key={i}>
          {finite(column.above) && column.above > 0 && <path fill={`url(#${id})`} d={bar(left(i), wide, base, base - Math.max(1.5, column.above * scale))} />}
          {finite(column.below) && column.below > 0 && <path className="hz-column-below" d={bar(left(i), wide, base + 2, base + 2 + Math.max(1.5, column.below * scale - 2))} />}
        </g>)}
        <line className="hz-waterline" x2={width} y1={base + 1} y2={base + 1} />
        {columns.map((column, i) => i % step === 0 && <text key={i} className="hz-tick" x={from(i) + slot / 2} y={height - 6} textAnchor="middle">{column.label}</text>)}
        {active !== null && <Glide to={{ tip }}>{({ tip }) => <g className="hz-reading" transform={`translate(${tip},${TOP - 14})`}>
          <rect width={TIP} height={36 + lines.length * 22} rx="16" /><text className="hz-reading-title" x="16" y="25">{selected.title}</text>
          {lines.map(([name, value, kind], i) => <g key={name} transform={`translate(16,${47 + i * 22})`}><line className={`hz-key ${kind}`} x2="12" y1="-4.5" y2="-4.5" /><text x="20">{name}</text>
            <text className="hz-reading-value" x={TIP - 32} textAnchor="end">{value}</text></g>)}</g>}</Glide>}
      </svg>
    </div></div>;
}
