import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { CONFIG, GW_SETTINGS, GW_SUMMARY, HEALTH, SYSTEM } from "./fixtures/router";

async function largeNetwork(page: Page) {
  const now = 1_797_000_000;
  const devices = Array.from({ length: 512 }, (_, i) => ({
    address: `192.168.${Math.floor(i / 250)}.${i % 250 + 2}`,
    hostname: `device-${String(i).padStart(3, "0")}`,
    last_seen_epoch: now - i,
    rx_bytes: 1024 - i, tx_bytes: i * 2, total_bytes: 1024 + i,
  }));
  const month = new Date(now * 1000).toISOString().slice(0, 7);
  const accounting = {
    available: true, enabled: true, updated_at: new Date(now * 1000).toISOString(),
    months: [
      { month, devices, total_bytes: devices.reduce((sum, device) => sum + device.total_bytes, 0) },
      { month: "2026-10", devices: devices.slice(0, 1), total_bytes: 1024 },
    ],
  };
  const responses: Record<string, unknown> = {
    "/api/v1/auth/session": { authenticated: true, csrf_token: "test" },
    "/api/v1/config": { ...CONFIG, lan: { ...CONFIG.lan, cidr: "192.168.0.0/22" }, accounting: { enabled: true, retention_months: 13 } },
    "/api/v1/system": { ...SYSTEM, runtime: { ...SYSTEM.runtime, dhcp_leases: [] } },
    "/api/v1/health": HEALTH, "/api/v1/gateway/settings": GW_SETTINGS, "/api/v1/gateway/summary": GW_SUMMARY,
    "/api/v1/devices/pauses": { pauses: [] }, "/api/v1/accounting": accounting, "/api/v1/snapshots": [],
  };
  await page.addInitScript(() => localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now())));
  await page.route("**/api/v1/**", route => route.fulfill({ json: responses[new URL(route.request().url()).pathname] ?? {} }));
  return accounting;
}

for (const view of ["traffic", "overview"]) {
  test(`${view} searches the entire 512-device list`, async ({ page }, testInfo) => {
    const traffic = view === "traffic";
    await largeNetwork(page);
    await page.goto(`/#${view}`);
    const table = page.locator(traffic ? ".traffic-devices" : "#overview-devices");
    const rows = table.locator("tbody tr");
    const search = table.getByLabel(traffic ? "Search monthly traffic" : "Search devices by name, IP or MAC");
    await expect(rows.first()).toContainText(traffic ? "device-511" : "device-000");
    await search.fill(traffic ? "DEVICE-000" : "DEVICE-511");
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(traffic ? "device-000" : "device-511");
    await search.clear();
    if (process.env.MEASURE_DEVICES) {
      const timings = await search.evaluate(async (input: HTMLInputElement) => {
        const write = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        const table = input.closest(".traffic-devices, #overview-devices")!;
        const samples: number[] = [];
        for (let run = 0; run < 15; run++) {
          const start = performance.now();
          for (const term of ["1", "19", "192", "192.", "192.1", "192.16", "192.168", "192.168.", "192.168.2.", ""]) {
            write.call(input, term);
            input.dispatchEvent(new Event("input", { bubbles: true }));
            await Promise.resolve();
            if ((term === "192.168.2.") !== (table.querySelectorAll("tbody tr").length === 12)) {
              throw new Error("Search did not commit before measurement");
            }
          }
          if (run >= 4) samples.push(performance.now() - start);
        }
        return samples.sort((a, b) => a - b);
      });
      console.log(`${testInfo.project.name} ${view}: 512 devices, 10 inputs, median ${timings[5].toFixed(2)} ms`);
      return;
    }
    await expect(rows).toHaveCount(25);
    const pager = table.locator(".table-pager");
    await expect(pager).toContainText("1–25 of 512");
    await pager.getByRole("button", { name: "Next" }).click();
    await expect(pager).toContainText("26–50 of 512");
    await expect(table.locator(traffic ? "h3" : "h2")).toBeFocused();
    await pager.getByLabel("Go to page").selectOption("20");
    await expect(pager).toContainText("501–512 of 512");
    await expect(rows).toHaveCount(12);
    await expect(pager.getByRole("button", { name: "Next" })).toBeDisabled();
    await search.fill("  DEVICE-0  ");
    await expect(pager).toContainText("1–25 of 100");
    await expect(rows.first()).toContainText(traffic ? "device-099" : "device-000");
    await page.setViewportSize({ width: 320, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    if (traffic) {
      await pager.getByRole("button", { name: "Next" }).click();
      await page.getByLabel("Sort monthly traffic").selectOption("name");
      await expect(rows.first()).toContainText("device-000");
      const pending = page.waitForEvent("download");
      await table.getByRole("button", { name: "Export CSV" }).click();
      const download = await pending;
      const csv = await readFile(await download.path(), "utf8");
      const records = csv.trim().split("\r\n");
      expect(records).toHaveLength(101);
      expect(records[1]).toContain('"device-000","192.168.0.2",1024,0,1024');
      expect(records.at(-1)).toContain('"device-099"');
      await search.fill("absent");
      await expect(table.getByRole("button", { name: "Export CSV" })).toBeDisabled();
      await search.clear();
      await pager.getByRole("button", { name: "Next" }).click();
      await page.getByRole("tab").first().press("ArrowRight");
      await expect(page.getByRole("tab").last()).toBeFocused();
      await expect(rows).toHaveCount(1);
      await page.getByRole("tab").last().press("Home");
      await expect(pager).toContainText("1–25 of 512");
    }
  });
}

test("a shorter monthly refresh clamps the page even when the list grows again", async ({ page }) => {
  const accounting = await largeNetwork(page);
  const month = accounting.months[0];
  const all = month.devices;
  await page.goto("/#traffic");
  const table = page.locator(".traffic-devices");
  await table.getByLabel("Go to page").selectOption("20");
  month.devices = all.slice(0, 26);
  await table.getByRole("button", { name: "Refresh" }).click();
  await expect(table.locator(".table-pager")).toContainText("26–26 of 26");
  month.devices = all;
  await table.getByRole("button", { name: "Refresh" }).click();
  await expect(table.locator(".table-pager")).toContainText("26–50 of 512");
});

test("older retained months are loaded only on request and collapse to the latest month", async ({ page }) => {
  const accounting = await largeNetwork(page);
  const months = Array.from({ length: 8 }, (_, index) => ({
    ...accounting.months[1], month: "2026-" + String(12 - index).padStart(2, "0"),
  }));
  const limits: number[] = [];
  await page.route("**/api/v1/accounting?months=*", route => {
    const limit = Number(new URL(route.request().url()).searchParams.get("months"));
    limits.push(limit);
    return route.fulfill({ json: { ...accounting, months: months.slice(0, limit) } });
  });
  await page.goto("/#traffic");
  const tabs = page.getByRole("tablist", { name: "Accounting month" }).getByRole("tab");
  await expect(tabs).toHaveCount(6);
  expect(limits).toEqual([6]);
  await page.getByRole("button", { name: "Show older months" }).click();
  await expect(tabs).toHaveCount(8);
  expect(limits).toEqual([6, 13]);
  await tabs.last().click();
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await page.getByRole("button", { name: "Latest 6 months" }).click();
  await expect(tabs).toHaveCount(6);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
});
