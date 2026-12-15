import { expect, it } from "vitest";
import { deviceRows, filterDevices, sortDevices } from "./deviceInventory";

const lease = { hostname: "tablet", ip_address: "192.0.2.10", expires_at: 0, mac: "02:00:00:00:00:10" };
const reservation = { id: "printer", hostname: "printer", ip_address: lease.ip_address, mac: "02:00:00:00:00:11" };
const traffic = [
  { address: "192.0.2.2", month_bytes: 0, last_seen_epoch: 400, new_this_month: false },
  { address: lease.ip_address, month_bytes: 10, last_seen_epoch: 399, new_this_month: true },
  { address: "192.0.2.100", month_bytes: 10, last_seen_epoch: 1001, new_this_month: false },
];
const rows = deviceRows([lease], [reservation], [{ ip: "192.0.2.1", until_unix: 0 }], traffic, 1000);

it("finds a conflicting reservation by either recorded name or MAC", () => {
  for (const search of ["TABLET", " printer ", lease.mac, reservation.mac]) {
    const result = filterDevices(rows, "conflict", search);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ name: "printer", lease, reservation, conflict: true });
  }
});

it("ranks measured zero ahead of missing usage and breaks ties by numeric address", () => {
  expect(sortDevices(rows, "traffic").map(row => row.ip)).toEqual(["192.0.2.10", "192.0.2.100", "192.0.2.2", "192.0.2.1"]);
  expect(sortDevices(rows, "ip").map(row => row.ip)).toEqual(["192.0.2.1", "192.0.2.2", "192.0.2.10", "192.0.2.100"]);
  expect(filterDevices(rows, "new", "").map(row => row.ip)).toEqual([lease.ip_address]);
});

it("uses the ten-minute boundary, excludes future timestamps and separates pause-only addresses from history", () => {
  expect(filterDevices(rows, "recent", "").map(row => row.ip)).toEqual(["192.0.2.2"]);
  expect(filterDevices(rows, "paused", "").map(row => row.ip)).toEqual(["192.0.2.1"]);
  expect(filterDevices(rows, "history", "").map(row => row.ip)).toEqual(["192.0.2.2", "192.0.2.100"]);
});
