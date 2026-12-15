import { networkFixture } from "./fixtures/network";
import { expect, test, type Page } from "@playwright/test";
import { CONFIG, SYSTEM, HEALTH, GW_SUMMARY, GW_SETTINGS } from "./fixtures/router";

async function setup(page: Page, enabled = true) {
  await page.addInitScript(() => localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now())));
  // The browser deliberately has a different clock from the appliance.
  const now = Date.parse("2026-10-01T00:02:00Z") / 1000;
  const names = ["active-laptop", "sleeping-laptop", "lease-only"];
  const leases = names.map((hostname, i) => ({ hostname, mac: `02:00:00:00:00:0${i}`, ip_address: `192.168.1.${100 + i}`, expires_at: now + 86400 }));
  const usage = (address: string, last_seen_epoch: number, hostname?: string) => ({ address, last_seen_epoch, hostname, rx_bytes: 100, tx_bytes: 50, total_bytes: 150 });
  const state = { fail: false, empty: false, writes: 0 };
  await page.route("**/api/v1/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") state.writes++;
    if (path === "/api/v1/accounting" && state.fail) return route.fulfill({ status: 503, body: "Unavailable" });
    const data: Record<string, unknown> = {
      "/api/v1/auth/session": { authenticated: true, csrf_token: "test" },
      "/api/v1/config": { ...CONFIG, accounting: { enabled, retention_months: 13 } },
      "/api/v1/system": { ...SYSTEM, runtime: { ...SYSTEM.runtime, dhcp_leases: leases } },
      "/api/v1/health": HEALTH, "/api/v1/gateway/summary": GW_SUMMARY,
      "/api/v1/gateway/settings": GW_SETTINGS, "/api/v1/snapshots": [],
      "/api/v1/devices/pauses": { pauses: [] },
      "/api/v1/accounting": { available: true, enabled, updated_at: new Date(now * 1000).toISOString(), months: state.empty ? [] : [
        { month: "2026-10", devices: [usage(leases[0].ip_address, now - 60), usage(leases[1].ip_address, now - 3600)] },
        { month: "2026-09", devices: [{ ...usage("192.168.1.200", now - 300, "static-sensor"), mac: leases[2].mac }] },
      ] },
    };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(data[path] ?? networkFixture(path, CONFIG, leases) ?? {}) });
  });
  return state;
}

for (const design of ["noema", "studio"]) {
  test(`${design}: Overview shows recent activity and links to the full known list`, async ({ page }) => {
    await page.addInitScript(design => {
      localStorage.setItem("minimalrouter:design", design);
      localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now()));
    }, design);
    const state = await setup(page);
    await page.goto("/#overview");
    const section = page.locator("#overview-devices");
    await expect(section.getByRole("heading", { name: "Active devices" })).toBeVisible();
    await expect(section.locator(".device-hostname")).toHaveText(["active-laptop", "static-sensor"]);
    expect(await section.evaluate(el => el.clientWidth)).toBeGreaterThan(250);
    await expect(section.locator("tbody tr").first()).toContainText("New IP this month");
    await expect(section.locator("tbody tr").last()).not.toContainText("New IP this month");
    await expect(section.locator(".elegant-cell-expires")).toHaveText(["1 min ago", "5 min ago"]);
    await expect(page.locator(".overview-speed-test")).toBeVisible();
    await expect(page.locator(".overview-top-traffic")).toBeVisible();
    await expect(section.getByRole("button", { name: "Wake active-laptop" })).toBeVisible();
    await expect(section.locator("thead")).toContainText("Last seen");
    await section.getByPlaceholder("Search name, IP or MAC").fill("sleeping");
    await expect(section.getByText("No devices match your search.")).toBeVisible();
    await section.getByRole("link", { name: "View all devices" }).click();
    await expect(page.getByRole("heading", { name: "Devices & reservations", exact: true })).toBeInViewport();
    await expect(page.locator(".net-device-identity strong")).toHaveText(["active-laptop", "lease-only", "sleeping-laptop"]);
    expect(state.writes).toBe(0);
  });
}

test("disabled accounting and failures are not presented as zero connected devices", async ({ page }) => {
  const state = await setup(page, false);
  await page.goto("/#overview");
  const section = page.locator("#overview-devices");
  await expect(section.getByText("Device activity is unavailable while traffic accounting is off.")).toBeVisible();
  await expect(section.locator(".device-hostname")).toHaveCount(0);
  await section.getByRole("link", { name: "View all devices" }).click();
  await expect(page.locator(".net-device-identity strong")).toHaveCount(3);
  expect(state.writes).toBe(0);
});

test("activity clears on failed refresh and recovers, with a separate measured-empty state", async ({ page }) => {
  const state = await setup(page);
  await page.clock.install();
  await page.goto("/#overview");
  const section = page.locator("#overview-devices");
  await expect(section.locator(".device-hostname")).toHaveCount(2);
  state.fail = true;
  await page.clock.runFor(31000);
  await expect(section.getByText("Device activity is temporarily unavailable.")).toBeVisible();
  await expect(section.locator(".device-hostname")).toHaveCount(0);
  state.fail = false;
  await page.clock.runFor(31000);
  await expect(section.locator(".device-hostname")).toHaveCount(2);
  state.empty = true;
  await page.clock.runFor(31000);
  await expect(section.getByText("No device traffic recorded in the last 10 minutes.")).toBeVisible();
  await expect(section.locator(".modern-device-count")).toHaveText("0 active");
  expect(state.writes).toBe(0);
});

test("a failed pause check blocks changes until retry, without hiding activity", async ({ page }) => {
  const state = await setup(page);
  let healthy = false;
  await page.route("**/api/v1/devices/pauses", route =>
    route.fulfill({ json: healthy ? { pauses: [] } : { pauses: [null] } }));
  await page.goto("/#overview");
  const section = page.locator("#overview-devices");
  const pause = section.getByRole("button", { name: "Pause Internet" }).first();
  await expect(section.locator(".device-hostname")).toHaveCount(2);
  await expect(section).toContainText("Internet pause state unavailable");
  await expect(pause).toBeDisabled();
  healthy = true;
  await section.getByRole("button", { name: "Retry" }).click();
  await expect(section).not.toContainText("Internet pause state unavailable");
  await expect(pause).toBeEnabled();
  expect(state.writes).toBe(0);
});

test("an IP conflict keeps activity visible and prevents actions against the wrong host", async ({ page }) => {
  const state = await setup(page);
  await page.route("**/api/v1/config", route => route.fulfill({ json: {
    ...CONFIG, accounting: { enabled: true, retention_months: 13 },
    dhcp: { ...CONFIG.dhcp, static_leases: [{ id: "fixed", ip_address: "192.168.1.100", hostname: "different", mac: "02:00:00:00:00:99" }] },
  } }));
  await page.goto("/#overview");
  const row = page.locator("#overview-devices tbody tr").first();
  await expect(row).toContainText("Address conflict");
  await expect(row.getByRole("button", { name: "Pause Internet" })).toBeDisabled();
  await expect(row.getByRole("button", { name: /Wake|Reserve IP/ })).toHaveCount(0);
  expect(state.writes).toBe(0);
});

for (const theme of ["light", "dark"]) {
  test(`active devices keep compact aligned columns and usable phone cards in ${theme} mode`, async ({ page }) => {
    await page.addInitScript(theme => {
      localStorage.setItem("minimalrouter:design", "noema");
      localStorage.setItem("minimalrouter:theme", theme);
    }, theme);
    const state = await setup(page);
    await page.goto("/#overview");
    const table = page.getByRole("table", { name: "Active devices", exact: true });
    await expect(table.locator("tbody tr")).toHaveCount(2);
    for (const width of [1280, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      const header = table.locator("thead");
      if (width >= 1024) await expect(header).toBeVisible();
      else await expect(header).toBeHidden();
      const rows = await table.locator("tbody tr").evaluateAll(rows => rows.map(row => {
        const box = (selector: string) => {
          const rect = row.querySelector(selector)!.getBoundingClientRect();
          return { x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom };
        };
        return { height: row.getBoundingClientRect().height, name: box(".elegant-cell-name"), address: box(".elegant-cell-ip"), seen: box(".elegant-cell-expires"), actions: box(".elegant-cell-actions"), pause: box(".device-pause-button") };
      }));
      for (const row of rows) {
        expect(row.height).toBeLessThan(width >= 1024 ? 145 : 280);
        expect(row.pause.right).toBeLessThanOrEqual(width);
        if (width >= 1024) {
          expect(row.name.y).toBeCloseTo(row.address.y, 0);
          expect(row.address.y).toBeCloseTo(row.actions.y, 0);
          expect(row.name.right).toBeLessThanOrEqual(row.address.x + 1);
          expect(row.address.right).toBeLessThanOrEqual(row.seen.x + 1);
        } else {
          expect(row.address.y).toBeGreaterThanOrEqual(row.name.bottom);
          expect(row.actions.y).toBeGreaterThanOrEqual(row.address.bottom);
        }
      }
      expect(rows[0].pause.x).toBeCloseTo(rows[1].pause.x, 0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
    await expect(table.locator("tbody tr").last().getByRole("button", { name: "Pause Internet", exact: true })).toBeDisabled();
    await table.locator("tbody tr").first().getByRole("button", { name: "Pause Internet", exact: true }).click();
    await expect(table.getByRole("group", { name: "Pause duration" })).toBeVisible();
    await expect(table.getByRole("button", { name: "15 min", exact: true })).toBeVisible();
    await table.getByRole("button", { name: "Until resumed" }).click({ trial: true });
    await page.keyboard.press("Escape");
    await expect(table.getByRole("group", { name: "Pause duration" })).toBeHidden();
    expect(state.writes).toBe(0);
  });
}
