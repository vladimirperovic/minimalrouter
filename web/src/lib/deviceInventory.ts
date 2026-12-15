import type { StaticLease } from "../api-types";
import { isRecentActivity } from "./deviceActivity";
import { ipNumber, type DeviceInventory, type Lease } from "./network";

export type Pause = { ip: string; until_unix: number };
type Device = {
  ip: string;
  mac: string;
  name: string;
  lease?: Lease;
  reservation?: StaticLease;
  pause?: Pause;
  lastSeen?: number;
  bytes?: number;
  isNew?: boolean;
  conflict?: boolean;
};
export type DeviceRow = Device & { numericIP: number; searchText: string; recent: boolean };

export function deviceRows(
  leases: Lease[],
  reservations: StaticLease[],
  pauses: Pause[],
  activity: DeviceInventory["activity"]["devices"],
  observedAt: number,
): DeviceRow[] {
  // Traffic and pauses belong to the IP, even if its lease has since changed.
  const byIP = new Map<string, Device>();
  for (const item of activity) {
    byIP.set(item.address, {
      ip: item.address, mac: "", name: "Unknown device",
      lastSeen: item.last_seen_epoch, bytes: item.month_bytes, isNew: item.new_this_month,
    });
  }
  for (const lease of leases) {
    byIP.set(lease.ip_address, {
      ...byIP.get(lease.ip_address), ip: lease.ip_address,
      mac: lease.mac, name: lease.hostname || "Unnamed device", lease,
    });
  }
  for (const reservation of reservations) {
    const existing = byIP.get(reservation.ip_address);
    byIP.set(reservation.ip_address, {
      ...existing, ip: reservation.ip_address, mac: reservation.mac,
      name: reservation.hostname || existing?.name || "Unnamed device",
      reservation,
      conflict: Boolean(existing?.lease && existing.mac.toLowerCase() !== reservation.mac.toLowerCase()),
    });
  }
  for (const pause of pauses) {
    const existing = byIP.get(pause.ip);
    if (existing) existing.pause = pause;
    else byIP.set(pause.ip, { ip: pause.ip, mac: "", name: "Paused address", pause });
  }
  return Array.from(byIP.values(), row => ({
    ...row,
    numericIP: ipNumber(row.ip),
    recent: isRecentActivity(row.lastSeen, observedAt),
    searchText: [row.name, row.mac, row.ip, row.lease?.hostname, row.lease?.mac].join(" ").toLowerCase(),
  }));
}

export function sortDevices(rows: DeviceRow[], sort: string) {
  const byIP = (a: DeviceRow, b: DeviceRow) => a.numericIP - b.numericIP;
  return [...rows].sort((a, b) => {
    if (sort === "ip") return byIP(a, b);
    if (sort === "seen") return (b.lastSeen ?? 0) - (a.lastSeen ?? 0) || byIP(a, b);
    if (sort === "traffic") return (b.bytes ?? -1) - (a.bytes ?? -1) || byIP(a, b);
    return a.name.localeCompare(b.name) || byIP(a, b);
  });
}

export function filterDevices(rows: DeviceRow[], filter: string, search: string) {
  const term = search.trim().toLowerCase();
  if (!term && filter === "all") return rows;
  return rows.filter(row => {
    if (term && !row.searchText.includes(term)) return false;
    switch (filter) {
      case "leased": return row.lease;
      case "reserved": return row.reservation;
      case "history": return !row.lease && !row.reservation && row.lastSeen;
      case "paused": return row.pause;
      case "conflict": return row.conflict;
      case "recent": return row.recent;
      case "new": return row.isNew;
      default: return true;
    }
  });
}
