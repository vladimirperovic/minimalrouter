import { describe, expect, it } from "vitest";
import { sortUsage, usageCSV } from "./monthlyTraffic";

const usage = { address: "192.0.2.1", hostname: "B", rx_bytes: 40, tx_bytes: 10, total_bytes: 50 };
describe("monthly usage", () => {
  it("orders a copy, keeping download, upload and the total distinct", () => {
    const second = { ...usage, address: "192.0.2.2", hostname: "A", rx_bytes: 5, tx_bytes: 30, total_bytes: 35 };
    const devices = [usage, second];
    expect(sortUsage(devices, "name")).toEqual([second, usage]);
    expect(sortUsage(devices, "download")).toEqual([usage, second]);
    expect(sortUsage(devices, "upload")).toEqual([second, usage]);
    expect(sortUsage(devices, "total")).toEqual([usage, second]);
    expect(devices).toEqual([usage, second]);
  });
  it("preserves bytes and escapes commas, quotes and newlines in a single record", () => {
    const csv = usageCSV("2026-11", [{ ...usage, hostname: 'Desk, "PC"\nLab' }]);
    expect(csv.trim().split("\r\n")[1]).toBe('"2026-11","Desk, ""PC"" Lab","192.0.2.1",40,10,50');
  });
  it.each(["=SUM(A1)", "\t+1", " -1", "@host", "＝A1"])("exports %s as text", hostname => {
    expect(usageCSV("2026-11", [{ ...usage, hostname }]).split("\r\n")[1]).toMatch(/^"2026-11","'/);
  });
});
