import { networkFixture } from "./fixtures/network";
import { expect, test, type Page } from "@playwright/test";
import { CONFIG, SYSTEM, HEALTH, GW_SUMMARY, GW_SETTINGS } from "./fixtures/router";

async function setup(page: Page, enabled = true) {
  await page.addInitScript(() => localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now())));
  // The browser deliberately has a different clock from the appliance.
  const now = Date.parse("2026-10-01T00:02:00Z") / 1000;
  const names = ["active-laptop", "sleeping-laptop", "lease-only"];
  const leases = names.map((hostname, i) => ({ hostname, mac: `02:00:00:00:00:0${i}`, ip_address: `192.168.1.${100 + i}`, expires_at: now + 86400 }));
  const sensor = { id: "sensor", hostname: "static-sensor", ip_address: "192.168.1.200", mac: "02:00:00:00:00:04" };
  const config = { ...CONFIG, accounting: { enabled, retention_months: 13 }, dhcp: { ...CONFIG.dhcp, static_leases: [sensor] } };
  const usage = (address: string, seconds: number) => ({ address, last_seen_epoch: now - seconds, month_bytes: 150, new_this_month: seconds < 120 });
  const state = { fail: false, empty: false, writes: 0 };
  await page.route("**/api/v1/**", async route => {
    const path = new URL(route.request().url()).pathname;
    if (route.request().method() !== "GET") state.writes++;
    if (path === "/api/v1/network/devices" && state.fail) return route.fulfill({ status: 503, body: "Unavailable" });
    const data: Record<string, unknown> = {
      "/api/v1/auth/session": { authenticated: true, csrf_token: "test" },
      "/api/v1/config": config,
      "/api/v1/system": { ...SYSTEM, runtime: { ...SYSTEM.runtime, dhcp_leases: leases } },
      "/api/v1/health": HEALTH, "/api/v1/gateway/summary": GW_SUMMARY,
      "/api/v1/gateway/settings": GW_SETTINGS, "/api/v1/snapshots": [],
      "/api/v1/devices/pauses": { pauses: [] },
      "/api/v1/network/devices": {
        ...networkFixture(path, config, leases), updated_at: new Date(now * 1000).toISOString(),
        activity: { available: true, enabled, devices: state.empty ? [] : [
          usage(leases[0].ip_address, 60), usage(leases[1].ip_address, 3600), usage(sensor.ip_address, 300),
        ] },
      },
    };
    await route.fulfill({ json: data[path] ?? networkFixture(path, config, leases) ?? {} });
  });
  return state;
}

for (const design of ["horizon", "silver"]) {
  test(`${design} shows recent activity by the router clock and links to the full device list`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem("minimalrouter:design", value), design);
    const state = await setup(page);
    await page.goto("/#overview");
    const section = page.locator("#overview-devices");
    await expect(section.getByRole("heading", { name: "2 active devices" })).toBeVisible();
    await expect(section.locator(".hz-device")).toHaveText(["active-laptop", "static-sensor"]);
    expect(await section.evaluate(el => el.clientWidth)).toBeGreaterThan(250);
    await expect(section.locator("li").first()).toContainText("new this month");
    await expect(section.locator("li").last()).not.toContainText("new this month");
    await expect(section.locator(".hz-aside")).toHaveText(["1 min ago", "5 min ago"]);
    await expect(page.getByRole("region", { name: "Traffic by device" })).toBeVisible();
    await expect(page.getByText("Line speed", { exact: true })).toBeVisible();
    await section.getByRole("button", { name: "active-laptop" }).click();
    await expect(page.getByRole("button", { name: "Wake active-laptop" })).toBeVisible();
    await page.keyboard.press("Escape");
    await section.getByLabel("Search active devices").fill("sleeping");
    await expect(section.getByText("No devices match your search.")).toBeVisible();
    await section.getByRole("link", { name: "All devices" }).click();
    await expect(page.locator("#network-devices h2")).toBeInViewport();
    await expect(page.locator("#network-devices .hz-row-open")).toHaveText(["active-laptop", "lease-only", "sleeping-laptop", "static-sensor"]);
    expect(state.writes).toBe(0);
  });
}

test("disabled accounting is distinct from zero active devices", async ({ page }) => {
  const state = await setup(page, false);
  await page.goto("/#overview");
  const section = page.locator("#overview-devices");
  await expect(section.getByText(/Turn on counting under/)).toBeVisible();
  await expect(section.locator(".hz-device")).toHaveCount(0);
  await section.getByRole("link", { name: "All devices" }).click();
  await expect(page.locator("#network-devices .hz-row-open")).toHaveCount(4);
  expect(state.writes).toBe(0);
});

test("activity clears on failed refresh and recovers, with a separate measured-empty state", async ({ page }) => {
  const state = await setup(page);
  await page.clock.install();
  await page.goto("/#overview");
  const section = page.locator("#overview-devices");
  await expect(section.locator(".hz-device")).toHaveCount(2);
  state.fail = true;
  await page.clock.runFor(31000);
  await expect(section.getByText("The activity of devices could not be read.")).toBeVisible();
  await expect(section.locator(".hz-device")).toHaveCount(0);
  state.fail = false;
  await page.clock.runFor(31000);
  await expect(section.locator(".hz-device")).toHaveCount(2);
  state.empty = true;
  await page.clock.runFor(31000);
  await expect(section.getByText("No device moved traffic in the last ten minutes.")).toBeVisible();
  await expect(section.locator(".hz-device")).toHaveCount(0);
  expect(state.writes).toBe(0);
});

test("a failed pause check blocks changes until retry, without hiding activity", async ({ page }) => {
  const state = await setup(page);
  let healthy = false;
  await page.route("**/api/v1/devices/pauses", route =>
    route.fulfill({ json: healthy ? { pauses: [] } : { pauses: [null] } }));
  await page.goto("/#overview");
  const section = page.locator("#overview-devices");
  const pause = page.getByRole("dialog").getByRole("button", { name: "Pause for 15 min" });
  await expect(section.locator(".hz-device")).toHaveCount(2);
  await expect(section).toContainText("Internet pause state unavailable");
  await section.locator(".hz-device").first().click();
  await expect(pause).toBeDisabled();
  healthy = true;
  await page.getByRole("button", { name: "Retry pause status" }).click();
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
  const row = page.locator("#overview-devices li").first();
  await expect(row).toContainText("Address conflict");
  await row.locator(".hz-device").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Pause for 15 min" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: /Wake|Reserve IP/ })).toHaveCount(0);
  await expect(dialog.getByRole("switch", { name: /DNS filter for/ })).toBeDisabled();
  expect(state.writes).toBe(0);
});

for (const theme of ["light", "dark"]) {
  test(`active devices stay aligned with reachable actions in ${theme} mode`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem("minimalrouter:theme", value), theme);
    const state = await setup(page);
    await page.goto("/#overview");
    const rows = page.locator("#overview-devices li");
    await expect(rows).toHaveCount(2);
    for (const width of [1280, 1024, 390, 320]) {
      await page.setViewportSize({ width, height: 1000 });
      const boxes = await rows.evaluateAll(nodes => nodes.map(node => {
        const name = node.querySelector(".hz-device")!.getBoundingClientRect();
        const seen = node.querySelector(".hz-aside")!.getBoundingClientRect();
        return { height: node.getBoundingClientRect().height, left: name.left, right: name.right, seen: seen.left, end: seen.right };
      }));
      for (const row of boxes) {
        expect(row.height).toBeLessThan(width >= 1024 ? 145 : 280);
        expect(row.end).toBeLessThanOrEqual(width);
        expect(row.right).toBeLessThanOrEqual(row.seen + 1);
      }
      expect(boxes[0].left).toBeCloseTo(boxes[1].left, 0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    }
    await rows.first().locator(".hz-device").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Pause for 15 min" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Pause until resumed" }).click({ trial: true });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(state.writes).toBe(0);
  });
}
