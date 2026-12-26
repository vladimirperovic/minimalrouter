import { test, expect, type Page } from "@playwright/test";
import { CONFIG, SYSTEM, HEALTH, GW_SUMMARY, GW_SETTINGS } from "./fixtures/router";

async function fixture(page: Page) {
  const config = structuredClone(CONFIG) as typeof CONFIG & { wireguard: { peers: unknown[] }; adguard: { device_profiles: unknown[] } };
  config.accounting.enabled = true; config.dhcp.dns_servers = ["1.1.1.1", "9.9.9.9", "8.8.8.8"];
  Object.assign(config.wireguard, { peers: [{ id: "test-peer", name: "Travel laptop", public_key: "PUBLIC_TEST_KEY", allowed_ips: ["10.8.0.2/32"], enabled: true }] });
  Object.assign(config.adguard, { device_profiles: [{ id: "kids", name: "Kids", enabled: true, ip_addresses: ["192.168.1.100"], services: ["youtube"], schedule: { days: [1, 2, 3], start: "08:00", end: "20:00" } }] });
  let fail = false; const mutations: string[] = [];
  await page.addInitScript(() => localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now())));
  await page.route("**/api/v1/**", route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (!["GET", "HEAD"].includes(route.request().method())) mutations.push(path);
    const responses: Record<string, unknown> = {
      "/api/v1/auth/session": { authenticated: true, csrf_token: "test", totp_enabled: false }, "/api/v1/config": config, "/api/v1/system": SYSTEM, "/api/v1/health": HEALTH,
      "/api/v1/gateway/summary": GW_SUMMARY, "/api/v1/gateway/settings": GW_SETTINGS, "/api/v1/gateway/history": { points: [] }, "/api/v1/snapshots": [],
      "/api/v1/devices/pauses": { pauses: [] }, "/api/v1/audit/events": { events: [], matching_count: 0 }, "/api/v1/accounting": { available: true, enabled: true, months: [] },
      "/api/v1/firewall/activity": { available: true, collected_at: new Date().toISOString(), allowed: 1000, blocked: 25, points: [{ start: "2026-09-08T00:00:00Z", allowed: 1000, blocked: 25, samples: 30 }] },
    };
    if (path === "/api/v1/accounting/insights") {
      if (fail) return route.fulfill({ status: 503, body: "unavailable" });
      const period = url.searchParams.get("period"); const total = period === "7d" ? 8192 : 4096;
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ available: true, enabled: true, period, from: "2026-09-08T00:00:00Z", until: "2026-09-08T12:00:00Z", points: [{ start: "2026-09-08T00:00:00Z", rx_bytes: total * 0.75, tx_bytes: total * 0.25, total_bytes: total, samples: 12 }], devices: [{ hostname: "Travel laptop", address: "192.0.2.1", rx_bytes: total * 0.75, tx_bytes: total * 0.25, total_bytes: total }], rx_bytes: total * 0.75, tx_bytes: total * 0.25, total_bytes: total, peak_sample_mbps: 2.5 }) });
    }
    return route.fulfill({ contentType: "application/json", body: JSON.stringify(responses[path] ?? {}) });
  });
  return { mutations, fail: () => { fail = true; } };
}

test("monthly traffic search and ordering preserve shares and open the selected address", async ({ page }) => {
  const state = await fixture(page);
  let reads = 0;
  await page.route("**/api/v1/accounting?months=6", route => {
    reads++;
    return route.fulfill({ json: {
      available: true, enabled: true, months: [{ month: "2026-01", total_bytes: reads > 1 ? 8192 : 4096, devices: [
        { hostname: "Alpha", address: "192.0.2.1", rx_bytes: 0, tx_bytes: reads > 1 ? 2048 : 1024, total_bytes: reads > 1 ? 2048 : 1024 },
        { hostname: "Beta", address: "192.0.2.10", rx_bytes: reads > 1 ? 6144 : 3072, tx_bytes: 0, total_bytes: reads > 1 ? 6144 : 3072 },
      ] }],
    } });
  });
  await page.goto("/#traffic");
  const table = page.locator("#traffic-months table");
  const rows = table.locator("tbody tr");
  await expect(rows.first()).toContainText("Beta");
  await page.locator("#traffic-months").getByRole("button", { name: "Refresh", exact: true }).click();
  await expect.poll(() => reads).toBe(2);
  await expect(rows.first()).toContainText("6 KB");
  await page.getByLabel("Sort monthly traffic").selectOption("upload");
  await expect(rows.first()).toContainText("Alpha");
  await page.getByLabel("Search monthly traffic").fill("ALPH");
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("25.0%");
  await table.getByRole("button", { name: "Alpha", exact: true }).click();
  await expect(page.getByRole("dialog", { name: /192\.0\.2\.1/ })).toBeVisible();
  expect(page.url()).not.toContain("192.0.2");
  expect(state.mutations).toHaveLength(0);
});

for (const design of ["horizon", "silver"]) for (const mode of ["light", "dark"]) for (const width of [390, 1440]) for (const routes of [["traffic", "firewall", "security"], ["dns-filter", "wireguard"]]) {
  test(`${design} ${mode} ${width} ${routes.join("/")}: cards retain controls under strict CSP`, async ({ page, browserName }) => {
    if (browserName === "webkit" && process.platform === "linux") test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 1000 });
    await page.addInitScript(({ design, mode }) => { localStorage.setItem("minimalrouter:design", design); localStorage.setItem("minimalrouter:theme", mode); }, { design, mode });
    const state = await fixture(page); const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
    await page.route("**/", async route => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; style-src-attr 'none'; img-src 'self' data:; font-src 'self'; connect-src 'self'" } });
    });
    for (const route of routes) {
      await page.goto(`/#${route}`);
      await expect(page.locator(".hz-app")).toBeVisible();
      await expect(page.locator(`#${route}`)).toBeVisible();
      if (route === "traffic") {
        await expect(page.locator("#traffic-usage")).toContainText("4 KB");
        await expect(page.getByRole("heading", { name: "Most active" })).toBeVisible();
        await page.getByRole("button", { name: "7 days", exact: true }).click();
        await expect(page.locator("#traffic-usage")).toContainText("8 KB");
        await expect(page.locator("#traffic-devices")).toContainText("100.0%");
        expect(await page.locator("#traffic [style]").count()).toBe(0);
      }
      if (route === "firewall") await expect(page.locator("#firewall-activity")).toContainText("1K");
      if (route === "security") {
        await expect(page.locator("#sec-trusted").getByRole("button", { name: "Add network", exact: true })).toBeVisible();
        await expect(page.getByRole("button", { name: "Set up two-factor sign-in", exact: true })).toBeVisible();
      }
      if (route === "dns-filter") {
        await expect(page.getByRole("listitem", { name: "Kids", exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Edit Kids", exact: true }).click();
        await expect(page.getByRole("dialog", { name: "Kids" })).toBeVisible();
        await page.getByRole("button", { name: "Cancel", exact: true }).click();
      }
      if (route === "wireguard") {
        await expect(page.locator("#wireguard")).toContainText("Travel laptop");
        await page.getByRole("button", { name: "Manage Travel laptop", exact: true }).click();
        await expect(page.getByRole("dialog", { name: "Travel laptop" })).toBeVisible();
        await page.keyboard.press("Escape");
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), route).toBeLessThanOrEqual(1);
    }
    expect(errors).toEqual([]); expect(state.mutations).toEqual([]);
  });
}

test("traffic failure clears the old values and chart", async ({ page }) => {
  await page.clock.install(); const state = await fixture(page); await page.goto("/#traffic");
  await expect(page.locator("#traffic-usage")).toContainText("4 KB");
  state.fail(); await page.clock.fastForward(61_000);
  await expect(page.locator("#traffic-usage")).toContainText("Traffic history is unavailable.");
  await expect(page.locator("#traffic-devices progress")).toHaveCount(0);
  await expect(page.locator("#traffic-usage")).not.toContainText("4 KB");
});

test.describe("Monthly traffic", () => {
  test.use({ timezoneId: "America/Los_Angeles", locale: "en-US" });

  test("keeps UTC month labels and stops reading traffic on a hidden tab", async ({ page }) => {
    await page.clock.install();
    await fixture(page);
    let requests = 0;
    await page.route("**/api/v1/accounting?months=6", route => {
      requests++;
      return route.fulfill({ json: {
        available: true, enabled: true, months: [
          { month: "2026-01", total_bytes: 2048, devices: [] },
          { month: "2025-12", total_bytes: 1024, devices: [] },
        ],
      } });
    });
    await page.goto("/#traffic");
    await expect(page.getByRole("tab", { name: /January 2026/ })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("tab", { name: /December 2025/ }).click();
    await expect(page.getByRole("heading", { name: "December 2025" })).toBeVisible();
    const hide = (hidden: boolean) => page.evaluate(value => {
      Object.defineProperty(document, "hidden", { configurable: true, value });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    await hide(true);
    const before = requests;
    await page.clock.fastForward(65_000);
    expect(requests).toBe(before);
    await hide(false);
    await expect.poll(() => requests).toBe(before + 1);
  });

  test("does not fetch monthly totals or insights while accounting is off", async ({ page }) => {
    await page.clock.install();
    await fixture(page);
    await page.route("**/api/v1/config", route => route.fulfill({ json: { ...CONFIG, accounting: { enabled: false, retention_months: 13 } } }));
    let requests = 0;
    await page.route("**/api/v1/accounting**", route => {
      requests++;
      return route.fulfill({ json: {} });
    });
    await page.goto("/#traffic");
    await expect(page.getByText("Counting is off", { exact: true })).toBeVisible();
    await page.clock.fastForward(65_000);
    expect(requests).toBe(0);
  });
});
