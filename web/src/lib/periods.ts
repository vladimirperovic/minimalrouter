import { clock } from "../horizon/format";

/** The periods the router keeps statistics for. It counts days in UTC. */
export const periods = [["today", "Today"], ["yesterday", "Yesterday"], ["7d", "7 days"], ["30d", "30 days"]] as const;
export type Period = (typeof periods)[number][0];

/** Today and yesterday arrive hour by hour, the longer periods day by day. */
export const byHour = (period: string): boolean => period === "today" || period === "yesterday";

export const periodName = (period: string): string => periods.find(([id]) => id === period)?.[1].toLowerCase() ?? period;

export const utcDate = (value: Date, options: Intl.DateTimeFormatOptions): string => value.toLocaleDateString([], { ...options, timeZone: "UTC" });

/** What stands under a column, and above its tooltip. Hours follow the clock of the reader, days follow the router. */
export function columnNames(start: string, period: string, last: boolean): { label: string; title: string } {
  const time = new Date(start), running = last && period !== "yesterday" ? ", so far" : "";
  return byHour(period) ? { label: clock(time), title: clock(time) + running }
    : { label: utcDate(time, { day: "numeric", month: "short" }), title: utcDate(time, { weekday: "short", day: "numeric", month: "short" }) + running };
}

export const utcNote = (period: string, from: string): string =>
  `The router counts days in UTC${byHour(period) && new Date(from).getTimezoneOffset() !== 0 ? `, so this one began at ${clock(new Date(from))} your time` : ""}.`;
