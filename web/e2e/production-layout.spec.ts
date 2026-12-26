import { networkFixture } from "./fixtures/network";
import { expect, test, type Page } from "@playwright/test";
import { CONFIG, SYSTEM, HEALTH, GW_SUMMARY, GW_SETTINGS } from "./fixtures/router";

async function stub(page: Page) {
  const staticName = "workstation-with-a-long-name-and-static-reservation";
  const dynamicName = "another-workstation-with-a-long-name";
  const leases = [
    { hostname: staticName, mac: "02:00:00:00:00:14", ip_address: "192.168.1.14", expires_at: Math.floor(Date.now() / 1000) + 3600 },
    { hostname: dynamicName, mac: "02:00:00:00:00:15", ip_address: "192.168.1.150", expires_at: Math.floor(Date.now() / 1000) + 3600 },
  ];
  await page.route("**/api/v1/**", async route => {
    const p = new URL(route.request().url()).pathname;
    const data: Record<string, unknown> = {
      "/api/v1/auth/session": { authenticated: true, csrf_token: "test" },
      "/api/v1/config": { ...CONFIG, dhcp: { ...CONFIG.dhcp, static_leases: [{ id: "static", hostname: staticName, mac: leases[0].mac, ip_address: leases[0].ip_address }] } },
      "/api/v1/system": { ...SYSTEM, runtime: { ...SYSTEM.runtime, dhcp_leases: leases } },
      "/api/v1/health": { ...HEALTH, state: "healthy", checks: Array.from({ length: 12 }, (_, i) => ({ id: `check-${i}`, label: `Check ${i + 1}`, state: "healthy", summary: "The service is responding and its measured state is healthy." })) },
      "/api/v1/gateway/summary": GW_SUMMARY,
      "/api/v1/gateway/settings": GW_SETTINGS,
      "/api/v1/snapshots": [],
      "/api/v1/devices/pauses": { pauses: [] },
    };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(data[p] ?? networkFixture(p, CONFIG, leases) ?? {}) });
  });
}

for (const width of [390, 1024, 1440, 1920]) {
  test(`health fold expands in flow and closes without overlapping cards at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await stub(page);
    await page.goto("/#overview");
    const health = page.getByRole("region", { name: "Health checks", exact: true });
    await expect(health).toBeVisible();
    const before = (await health.boundingBox())!;
    await health.locator("summary").click();
    await expect(health.locator(".hz-fold-body")).toBeVisible();
    const expanded = (await health.boundingBox())!;
    const connection = (await page.getByRole("region", { name: "Connection", exact: true }).boundingBox())!;
    expect(expanded.height).toBeGreaterThan(before.height);
    expect(connection.y).toBeGreaterThanOrEqual(expanded.y + expanded.height);
    await health.locator("summary").click();
    await expect(health.locator(".hz-fold-body")).toBeHidden();
    expect((await health.boundingBox())!.height).toBeCloseTo(before.height, 0);
  });

  test(`long device names fit inside the table without horizontal overflow at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await stub(page);
    await page.goto("/#network");
    const table = page.locator("#network-devices");
    await expect(table.locator("tbody tr")).toHaveCount(2);
    for (const row of await table.locator("tbody tr").all()) {
      const boundary = (await row.boundingBox())!;
      const button = (await row.locator("button.hz-row-open").boundingBox())!;
      expect(button.x).toBeGreaterThanOrEqual(boundary.x);
      expect(button.x + button.width).toBeLessThanOrEqual(boundary.x + boundary.width + 1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

for (const design of ["horizon", "silver"]) {
  test(`${design}: Overview has one boot activity panel after navigation and reload`, async ({ page }) => {
    await page.addInitScript(design => {
      localStorage.setItem("minimalrouter:design", design);
      localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now()));
    }, design);
    await stub(page);
    const boot = page.locator("#boot-activity");
    await page.goto("/#overview");
    await expect(boot).toHaveCount(1);
    await page.goto("/#traffic");
    await expect(boot).toHaveCount(0);
    await page.goto("/#overview");
    await expect(boot).toHaveCount(1);
    await page.reload();
    await expect(boot).toHaveCount(1);
    await page.getByTitle("Appearance", { exact: true }).click();
    await page.getByRole("region", { name: "Appearance preferences" }).getByText(design === "horizon" ? "Silver" : "Horizon", { exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(boot).toHaveCount(1);
  });
}

for (const design of ["horizon", "silver"]) for (const width of [390, 1440]) {
  test(`${design} network at ${width}px: settings cards and full-width device table fit cleanly`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.addInitScript(design => {
      localStorage.setItem("minimalrouter:design", design);
      localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now()));
    }, design);
    await stub(page);
    await page.goto("/#network");
    for (const id of ["#dhcp-pool", "#internet-line", "#resolvers", "#local-names", "#lan-address", "#router-name"])
      await expect(page.locator(id)).toBeVisible();
    await page.locator("#internet-line button.hz-setting-open").click();
    const dialog = page.getByRole("dialog", { name: "Internet line" });
    await expect(dialog.locator('[name="wan_interface"]')).toBeVisible();
    await expect(dialog.locator('[name="pppoe_password"]')).toHaveAttribute("type", "password");
    await page.keyboard.press("Escape");
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}
