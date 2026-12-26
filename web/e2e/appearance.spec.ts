import { expect, test, type Page } from '@playwright/test';
import { CONFIG, SYSTEM, HEALTH, GW_SUMMARY, GW_SETTINGS } from './fixtures/router';

async function stub(page: Page, health: unknown = HEALTH) {
  const mutations: string[] = [];
  await page.addInitScript(() => localStorage.setItem('minimalrouter:wan-speed-estimate-attempt', String(Date.now())));
  await page.route('**/api/v1/**', route => {
    const path = new URL(route.request().url()).pathname;
    if (!['GET','HEAD'].includes(route.request().method())) mutations.push(path);
    const responses: Record<string, unknown> = {
      '/api/v1/auth/session': { authenticated: true, csrf_token: 'test' },
      '/api/v1/config': CONFIG, '/api/v1/system': SYSTEM, '/api/v1/health': health,
      '/api/v1/gateway/summary': GW_SUMMARY, '/api/v1/gateway/settings': GW_SETTINGS,
      '/api/v1/gateway/history': { points: [] }, '/api/v1/snapshots': [], '/api/v1/devices/pauses': { pauses: [] },
    };
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(responses[path] ?? {}) });
  });
  return mutations;
}
async function picker(page: Page) {
  const button = page.getByTitle("Appearance", { exact: true });
  if (await button.getAttribute("aria-expanded") !== "true") await button.click();
  return page.getByRole("region", { name: "Appearance preferences" });
}

test("desktop navigation reaches every page at laptop and desktop widths", async ({ page, isMobile }) => {
  test.skip(isMobile, "The phone uses the bottom navigation");
  await stub(page);
  await page.addInitScript(() => localStorage.setItem("minimalrouter:design", "studio"));
  await page.goto("/#overview");
  await expect(page.locator("html")).toHaveAttribute("data-design", "horizon");
  const nav = page.getByRole("navigation", { name: "Router sections" });
  const groups = nav.locator("[data-place]");
  await expect(groups).toHaveCount(6);
  for (const [width, height] of [[1366, 768], [1440, 900]]) {
    await page.setViewportSize({ width, height });
    const pages = new Set<string>();
    for (const group of await groups.all()) {
      await expect(group).toBeInViewport({ ratio: 0.99 });
      await group.hover();
      pages.add((await group.getAttribute("href"))!);
      const place = await group.getAttribute("data-place");
      if (place === "overview") continue;
      await expect(group).toHaveAttribute("aria-expanded", "true");
      for (const link of await nav.locator(".hz-pages a").all()) {
        await expect(link).toBeInViewport({ ratio: 0.99 });
        pages.add((await link.getAttribute("href"))!);
      }
    }
    expect(pages.size).toBe(16);
  }
});

test("design and color persist independently and switching preserves drafts", async ({ page }) => {
  const mutations = await stub(page);
  await page.goto("/#security");
  await expect(page.locator("html")).toHaveAttribute("data-design", "horizon");
  const draft = page.locator("#sec-trusted").getByLabel("Network", { exact: true });
  await draft.fill("172.16.10.0/24");
  let panel = await picker(page);
  await panel.getByText("Silver", { exact: true }).click();
  await panel.getByText("Dark", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-design", "silver");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.keyboard.press("Escape");
  await expect(page.getByTitle("Appearance", { exact: true })).toBeFocused();
  await expect(draft).toHaveValue("172.16.10.0/24");
  await draft.clear();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-design", "silver");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  panel = await picker(page);
  await panel.getByText("Horizon", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await panel.getByText("Light", { exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(mutations).toEqual([]);
});

for (const mode of ["light","dark"]) for (const width of [390,1024,1512]) {
  test(`Silver ${mode} at ${width}px has expandable health checks and accessible theme controls`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.addInitScript(mode => { localStorage.setItem("minimalrouter:design","silver"); localStorage.setItem("minimalrouter:theme",mode); },mode);
    await stub(page);
    await page.goto("/#overview");
    const health = page.getByRole("region", { name: "Health checks" });
    await expect(health).toContainText("All systems normal");
    const before = (await health.boundingBox())!;
    await health.locator("summary").click();
    await expect(health.locator(".hz-fold-body")).toBeVisible();
    const after = (await health.boundingBox())!;
    expect(after.height).toBeGreaterThan(before.height);
    const below = (await page.getByRole("region", { name: "Connection", exact: true }).boundingBox())!;
    expect(below.y).toBeGreaterThanOrEqual(after.y + after.height);
    await health.locator("summary").click();
    const panel = await picker(page);
    const bounds = (await panel.boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(0);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  });
}

test("unknown health is distinct from a confirmed Internet connection", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("minimalrouter:design","silver"));
  await stub(page, { state: "unknown", checks: [], headline: "No measured result" });
  await page.goto("/#overview");
  await expect(page.getByText(/Some checks could not be read/)).toBeVisible();
  await expect(page.getByText(/Status unknown/)).toBeVisible();
  await expect(page.getByText(/All systems normal/)).toHaveCount(0);
});

test("appearance works when local storage is unavailable", async ({ page }) => {
  await stub(page);
  await page.addInitScript(() => Object.defineProperty(window, "localStorage", { get() { throw new Error("Storage blocked"); } }));
  await page.goto("/#overview");
  const panel = await picker(page);
  await panel.getByText("Silver", { exact: true }).click();
  await panel.getByText("Dark", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-design","silver");
  await expect(page.locator("html")).toHaveAttribute("data-theme","dark");
});

test('Silver samples actual byte counters and clears stale throughput after a failed poll', async ({ page }) => {
  await stub(page);
  await page.addInitScript(() => localStorage.setItem('minimalrouter:design', 'silver'));
  await page.clock.install();
  let failed = false;
  let counter = 0;
  await page.route('**/api/v1/system?view=bandwidth', route => failed
    ? route.fulfill({ status: 503, body: '{}' })
    : route.fulfill({ json: { runtime: { available: true, counter_interface: 'ppp0', rx_bytes: ++counter * 1e7, tx_bytes: counter * 1e6 } } }));
  await page.goto('/#overview');
  const chart = page.getByRole("slider", { name: "Live bandwidth, last minute" });
  await expect.poll(async () => {
    await page.clock.fastForward(5500);
    return chart.locator(".hz-profile-line").first().isVisible();
  }).toBe(true);
  failed = true;
  await expect.poll(async () => {
    await page.clock.fastForward(5500);
    return page.getByText("Live speed unavailable", { exact: true }).isVisible();
  }).toBe(true);
  await expect(page.getByRole('slider', { name: 'Live bandwidth, last minute' }).locator('.hz-profile-line')).toHaveCount(0);
  await expect(page.getByLabel('Live speed', { exact: true })).toHaveCount(0);
});

test('Silver retains critical storage warnings', async ({ page }) => {
  await stub(page);
  await page.addInitScript(() => localStorage.setItem('minimalrouter:design', 'silver'));
  await page.route('**/api/v1/system', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ...SYSTEM, runtime: { ...SYSTEM.runtime, storage: { ...SYSTEM.runtime.storage, level: 'critical', usage_percent: 94 } } }) }));
  await page.goto('/#overview');
  await expect(page.getByRole('alert').filter({ hasText: 'Storage critical, 94% used.' })).toBeVisible();
});
test("operator guide search and color mode work when loaded directly", async ({ page, isMobile }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/help.html");
  const search = page.getByRole("searchbox", { name: "Search help" });
  await search.fill("unlikely-operator-query-1122");
  await expect(page.locator(".chapter:visible")).toHaveCount(0);
  await expect(page.locator("#helpCount")).toHaveText(/^0 \/ /);
  await search.clear();
  await expect(page.locator("#network")).toBeVisible();
  if (isMobile) {
    await page.getByRole("button", { name: "Table of contents" }).click();
    await expect(page.getByRole("navigation", { name: "Guide chapters" })).toBeVisible();
  }
  const color = await page.locator("body").evaluate(node => getComputedStyle(node).backgroundColor);
  await page.getByRole("button", { name: "Toggle theme" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("body")).not.toHaveCSS("background-color", color);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});
