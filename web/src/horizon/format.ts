const units = ["B", "KB", "MB", "GB", "TB"];

export function bytes(value: number): string {
  let size = Math.max(0, value), unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size.toFixed(unit < 2 || size >= 100 ? 0 : 1)} ${units[unit]}`;
}

/** An amount in the unit in which it is read, and the size of that unit in bytes. */
export function byteUnit(value: number): [value: number, size: number] {
  let size = 1;
  while (value / size >= 1024 && size < 1024 ** 4) size *= 1024;
  return [value / size, size];
}

/** Router counters, in megabits per second. */
export const mbps = (value: number): string => value >= 100 ? value.toFixed(0) : value >= 0.05 || value === 0 ? value.toFixed(1) : "< 0.1";

export const clock = (time: number | Date): string => new Date(time).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** A full hour, as short as the reader's own clock allows: "6 AM" or "06:00". */
const twelveHours = new Intl.DateTimeFormat([], { hour: "numeric" }).resolvedOptions().hour12;
export const hour = (time: number | Date): string => new Date(time).toLocaleTimeString([], twelveHours ? { hour: "numeric" } : { hour: "2-digit", minute: "2-digit" });

export const day = (time: number | Date): string => new Date(time).toLocaleDateString([], { day: "numeric", month: "short" });

export const moment = (time: number | Date): string => `${day(time)}, ${clock(time)}`;

export function duration(seconds: number | undefined): string {
  if (!seconds || seconds <= 0) return "Unavailable";
  const days = Math.floor(seconds / 86400), hours = Math.floor(seconds % 86400 / 3600), minutes = Math.floor(seconds % 3600 / 60);
  return days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h ${minutes}m` : `${Math.max(1, minutes)}m`;
}

export function ago(epoch: number | undefined, now = Date.now() / 1000): string {
  if (!epoch) return "Never";
  const seconds = Math.max(0, now - epoch);
  if (seconds < 60) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  if (seconds < 30 * 86400) return `${Math.floor(seconds / 86400)} d ago`;
  return new Date(epoch * 1000).toLocaleDateString();
}

export const count = (amount: number, one: string, many = `${one}s`): string => `${amount.toLocaleString()} ${amount === 1 ? one : many}`;

export const finite = (value: number | null | undefined): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;

/** Router states arrive in lower case with underscores. */
export const words = (state: string): string => state.charAt(0).toUpperCase() + state.slice(1).replaceAll("_", " ");
