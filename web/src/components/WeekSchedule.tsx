import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { createDefaultKidsGrid, endMinutes, gridToDayWindows, hourCoverage, minutes, paintScheduleHour, scheduleDays, type AccessWindow, type DayWindows, type ScheduleDay } from "../lib/deviceProfiles";
import { usePlotWidth } from "../lib/usePlotWidth";

const DAY = 1440, NAMES = 42, ROW = 17, FOOT = 24;
const hours = Array.from({ length: 24 }, (_, hour) => hour);
const hourName = (hour: number) => `${String(hour).padStart(2, "0")}:00`;
const allDay: AccessWindow[] = [{ start: "00:00", end: "23:59" }];
const everyDay = (windows: AccessWindow[]) => Object.fromEntries(scheduleDays.map(([day]) => [day, windows])) as unknown as DayWindows;

/** A week of allowed hours, one line for each day. The sun stands at the present moment. */
export function WeekChart({ windows, now, label, muted }: { windows: DayWindows; now: { day: number; minute: number } | null; label: string; muted?: boolean }) {
  const [box, width] = usePlotWidth<HTMLDivElement>(520);
  const x = (minute: number) => NAMES + minute / DAY * (width - NAMES - 8), y = (day: number) => ROW * day + ROW / 2 + 2, bottom = ROW * 7 + 4;
  return <div ref={box} className={`hz-week ${muted ? "is-off" : ""}`}><svg width={width} height={bottom + FOOT} viewBox={`0 0 ${width} ${bottom + FOOT}`} role="img" aria-label={label}>
    {[0, 6, 12, 18, 24].map(hour => <g key={hour}><line className="hz-grid" x1={x(hour * 60)} x2={x(hour * 60)} y1="4" y2={bottom} />
      <text x={x(hour * 60)} y={bottom + 18} textAnchor={hour === 0 ? "start" : hour === 24 ? "end" : "middle"}>{hourName(hour)}</text></g>)}
    {scheduleDays.map(([day, name], i) => <g key={day} className={i === now?.day ? "is-today" : undefined}><text y={y(i) + 4.5}>{name}</text>
      <line className="hz-week-off" x1={x(0)} x2={x(DAY)} y1={y(i)} y2={y(i)} />
      {windows[day].map((window, n) => { const from = x(minutes(window.start)), to = x(endMinutes(window.end)); return <rect key={n} x={from} y={y(i) - 3} width={Math.max(2, to - from)} height="6" rx="3" />; })}</g>)}
    {now && <circle cx={x(now.minute)} cy={y(now.day)} r="6.5" />}
  </svg></div>;
}

/** Paint the hours in which access is allowed. Exact minutes outside the painted hour stay as they are. */
export function WeekPainter({ windows, onChange, disabled }: { windows: DayWindows; onChange: (next: DayWindows) => void; disabled: boolean }) {
  const [focused, setFocused] = useState(0);
  const grid = useRef<HTMLDivElement>(null);
  const stroke = useRef<{ allowed: boolean; last: number } | null>(null);
  // Several cells can be painted before the next render.
  const latest = useRef(windows);
  useEffect(() => { latest.current = windows; }, [windows]);
  useEffect(() => {
    const stop = () => { stroke.current = null; };
    const ends = ["pointerup", "pointercancel", "blur"] as const;
    ends.forEach(type => window.addEventListener(type, stop));
    return () => ends.forEach(type => window.removeEventListener(type, stop));
  }, []);

  const set = (next: DayWindows) => { latest.current = next; onChange(next); };
  const setDay = (day: ScheduleDay, next: AccessWindow[]) => set({ ...latest.current, [day]: next });
  const paint = (slot: number, allowed: boolean) => { const day = scheduleDays[Math.floor(slot / 24)][0]; setDay(day, paintScheduleHour(latest.current[day], slot % 24, allowed)); };
  const covered = (slot: number) => hourCoverage(latest.current[scheduleDays[Math.floor(slot / 24)][0]], slot % 24);

  function follow(event: PointerEvent) {
    if (!stroke.current || disabled) return;
    const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-slot]");
    if (!cell || !grid.current?.contains(cell)) return;
    const slot = Number(cell.dataset.slot);
    if (slot !== stroke.current.last) { stroke.current.last = slot; paint(slot, stroke.current.allowed); }
  }
  function press(event: KeyboardEvent, slot: number) {
    if (event.key === " " || event.key === "Enter") { event.preventDefault(); paint(slot, covered(slot) < 1); return; }
    // On a narrow screen the days stand side by side, so the arrows change places too.
    const upright = grid.current !== null && getComputedStyle(grid.current).gridAutoFlow.startsWith("column");
    const step = { ArrowLeft: upright ? -24 : -1, ArrowRight: upright ? 24 : 1, ArrowUp: upright ? -1 : -24, ArrowDown: upright ? 1 : 24 }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(167, slot + step));
    setFocused(next);
    grid.current?.querySelector<HTMLElement>(`[data-slot="${next}"]`)?.focus();
  }

  return <fieldset className="hz-painter" disabled={disabled}><legend>Allowed time</legend>
    <div className="hz-toolbar"><p className="hz-hint">Draw over the hours in which access is allowed.</p>
      <div className="hz-row-actions"><button type="button" className="button quiet small" onClick={() => set(gridToDayWindows(createDefaultKidsGrid()))}>Evenings and weekend</button>
        <button type="button" className="button quiet small" onClick={() => set(everyDay(allDay))}>Always</button>
        <button type="button" className="button quiet small" onClick={() => set(everyDay([]))}>Never</button></div></div>
    <div ref={grid} className="hz-paint" onPointerMove={follow}>
      <span />{hours.map(hour => <span key={hour} className="hz-paint-hour">{String(hour).padStart(2, "0")}</span>)}
      {scheduleDays.map(([day, name], d) => {
        const full = hours.every(hour => hourCoverage(windows[day], hour) === 1);
        return <Fragment key={day}><button type="button" className="hz-paint-day" aria-label={`${full ? "Block" : "Allow"} all ${name}`} onClick={() => setDay(day, full ? [] : allDay)}>{name}</button>
          {hours.map(hour => {
            const slot = d * 24 + hour, share = hourCoverage(windows[day], hour);
            return <button key={hour} type="button" data-slot={slot} tabIndex={slot === focused ? 0 : -1} className={`hz-paint-cell ${share === 1 ? "is-allowed" : share > 0 ? "is-partial" : ""}`}
              aria-label={`${name} ${hourName(hour)} ${share === 1 ? "allowed" : share > 0 ? "partially allowed" : "blocked"}`} aria-pressed={share === 1 ? true : share > 0 ? "mixed" : false}
              onFocus={() => setFocused(slot)} onKeyDown={event => press(event, slot)} onPointerDown={event => {
                if (event.button !== 0) return;
                event.preventDefault();
                event.currentTarget.focus({ preventScroll: true });
                // Touch captures the pointer on the first cell. Release it, or the stroke never reaches the others.
                if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
                stroke.current = { allowed: share < 1, last: slot };
                paint(slot, share < 1);
              }} />;
          })}</Fragment>;
      })}
    </div>
    <p className="hz-legend"><span><i className="is-allowed" />Allowed</span><span><i className="is-partial" />Part of the hour</span><span><i className="is-blocked" />Blocked</span></p>
  </fieldset>;
}

/** The same week in hours and minutes. */
export function ExactTimes({ windows, onChange, disabled }: { windows: DayWindows; onChange: (next: DayWindows) => void; disabled: boolean }) {
  const setDay = (day: ScheduleDay, next: AccessWindow[]) => onChange({ ...windows, [day]: next });
  return <><p className="hz-hint">An end of 23:59 means through midnight.</p>
    <ul className="hz-rows hz-exact">{scheduleDays.map(([day, name]) => <li key={day}><strong>{name}</strong><div>
      {windows[day].map((window, i) => {
        const edit = (next: Partial<AccessWindow>) => setDay(day, windows[day].map((item, n) => n === i ? { ...item, ...next } : item));
        return <p key={i}><input type="time" required disabled={disabled} aria-label={`${name} start ${i + 1}`} value={window.start} onChange={event => edit({ start: event.target.value })} />
          <span>to</span><input type="time" required disabled={disabled} aria-label={`${name} end ${i + 1}`} value={window.end} onChange={event => edit({ end: event.target.value })} />
          <button type="button" className="button quiet small" disabled={disabled} aria-label={`Remove ${name} window ${i + 1}`} onClick={() => setDay(day, windows[day].filter((_, n) => n !== i))}>Remove</button></p>;
      })}
      {windows[day].length === 0 && <span className="hz-hint">Blocked all day</span>}
      <button type="button" className="hz-link" disabled={disabled || windows[day].length >= 12} aria-label={`Add ${name} window`} onClick={() => setDay(day, [...windows[day], { start: "19:00", end: "22:00" }])}>Add a time</button></div></li>)}</ul></>;
}
