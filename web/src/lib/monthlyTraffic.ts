import type { DeviceUsage } from "../api-types";

export function sortUsage(devices: DeviceUsage[], sort: string) {
  return [...devices].sort((a, b) => {
    if (sort === "name") return (a.hostname || "Unknown device").localeCompare(b.hostname || "Unknown device");
    if (sort === "download") return b.rx_bytes - a.rx_bytes;
    if (sort === "upload") return b.tx_bytes - a.tx_bytes;
    return b.total_bytes - a.total_bytes;
  });
}

// A device can supply its own hostname. Keep it in one text cell, including
// when opened by spreadsheet programs that interpret formulas on import.
function textCell(value: string) {
  const text = value.replace(/[\r\n\t]/g, " ");
  const prefix = /^\s*[=+@\-＝＋＠－]/u.test(text) ? "'" : "";
  return `"${prefix}${text.replaceAll('"', '""')}"`;
}

export function usageCSV(month: string, devices: DeviceUsage[]) {
  const rows = devices.map(device => [
    textCell(month), textCell(device.hostname ?? ""), textCell(device.address),
    device.rx_bytes, device.tx_bytes, device.total_bytes,
  ].join(","));
  return ["Month (UTC),Device,IP address,Download (bytes),Upload (bytes),Total (bytes)", ...rows, ""].join("\r\n");
}

export function downloadUsage(month: string, devices: DeviceUsage[]) {
  const blob = new Blob(["\uFEFF", usageCSV(month, devices)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `traffic-${month}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
