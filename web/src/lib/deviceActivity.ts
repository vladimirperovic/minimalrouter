import type { AccountingSnapshot, DeviceUsage } from "../api-types";

export const DEVICE_ACTIVITY_WINDOW_SECONDS = 10 * 60;

export function isRecentActivity(seen: number | undefined, now: number): boolean {
  return typeof seen === "number" && seen > 0 && seen <= now && now - seen <= DEVICE_ACTIVITY_WINDOW_SECONDS;
}

// Accounting omits empty months. Compare the same two UTC buckets as the
// inventory, even when today's first collection hasn't happened yet.
export function newAddresses(snapshot: AccountingSnapshot | null): Set<string> {
  const addresses = new Set<string>();
  if (!snapshot?.available || !snapshot.enabled) return addresses;
  const date = new Date(snapshot.updated_at);
  if (!Number.isFinite(date.getTime())) return addresses;
  const devices = () => snapshot.months?.find(month => month.month === date.toISOString().slice(0, 7))?.devices ?? [];
  for (const device of devices()) addresses.add(device.address);
  date.setUTCMonth(date.getUTCMonth() - 1, 1);
  for (const device of devices()) addresses.delete(device.address);
  return addresses;
}

// Accounting timestamps mark a collection with a positive byte delta, not a
// DHCP expiry or a live connectivity probe. Include the preceding month so a
// device does not disappear at midnight on the first day of a month.
export function recentDeviceActivity(snapshot: AccountingSnapshot | null, now: number): DeviceUsage[] {
  if (!snapshot?.available || !snapshot.enabled || !Number.isFinite(now)) return [];
  const devices = new Map<string, DeviceUsage>();
  for (const month of snapshot.months || []) {
    for (const device of month.devices || []) {
      const seen = device.last_seen_epoch;
      if (seen === undefined || !isRecentActivity(seen, now)) continue;
      const previous = devices.get(device.address);
      if (!previous || seen > previous.last_seen_epoch!) devices.set(device.address, device);
    }
  }
  return [...devices.values()].sort((a, b) => b.last_seen_epoch! - a.last_seen_epoch!);
}
