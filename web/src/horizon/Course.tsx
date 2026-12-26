import type { ReactNode } from "react";
import type { IconName } from "./icons";
import { Sign, type Tone } from "./ui";

export type Stop = {
  icon: IconName; title: ReactNode;
  /** "off" is not in use: the way goes past it. */
  tone?: Tone;
  children?: ReactNode;
};

/** The way of the connection, stop by stop, so a break shows where it is. */
export function Course({ label, stops, beat }: {
  label: string; stops: Stop[];
  /** Sends a light along the way: once for every fresh reading. */
  beat?: number;
}) {
  return <div className="hz-course"><ol aria-label={label}>{stops.map(({ icon, title, tone = "neutral", children }, i) => <li key={i} className={`is-${tone}`}>
    <Sign icon={icon} tone={tone} />
    {i < stops.length - 1 && <i className="hz-course-way" aria-hidden="true">{beat !== undefined && tone !== "off" && tone !== "bad" && <b key={beat} />}</i>}
    <div><h3>{title}</h3>{children && <div className="hz-course-text">{children}</div>}</div>
  </li>)}</ol></div>;
}
