import { expect, test, type Page } from "@playwright/test";
import { places } from "../src/horizon/places";
import { acceptConfirms } from "./fixtures/confirm";

test.use({ viewport: { width: 390, height: 844 } });

test.beforeEach(({ isMobile }) => {
  test.skip(process.env.MR_DEMO_E2E !== "1", "GitHub Pages demo build only");
  test.skip(!isMobile, "mobile-only demo regression");
});

async function fits(page: Page) {
  expect(await page.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - innerWidth)).toBeLessThanOrEqual(1);
}

test("the mobile navigation stays in reach and Logs shows all seven start-up steps vertically", async ({ page }) => {
  await page.goto("/");
  const tabs = page.getByRole("navigation", { name: "Router places" });
  await expect(tabs.getByRole("link")).toHaveCount(6);
  const before = await tabs.boundingBox();
  await page.evaluate(() => window.scrollTo(0, 320));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
  const after = await tabs.boundingBox();
  expect(before).not.toBeNull();
  expect(after).not.toBeNull();
  expect(Math.abs(after!.x - before!.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1);

  await tabs.getByRole("link", { name: "System" }).click();
  await page.locator('#security nav a[href="#logs"]').click();
  await expect(page.locator("#dashboard-title")).toHaveText("Logs");
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThanOrEqual(2);
  const rows = page.getByRole("list", { name: "What was ready and when" }).getByRole("listitem");
  await expect(rows).toHaveCount(7);
  await expect(rows.locator("strong")).toHaveText(["System", "Dashboard", "Settings", "Internet line", "DNS", "Internet", "WireGuard"]);
  expect(await rows.evaluateAll(nodes => nodes.every((node, index) =>
    !index || node.getBoundingClientRect().top >= nodes[index - 1].getBoundingClientRect().bottom - 1))).toBe(true);
  await fits(page);
});

for (const [design, width] of [["horizon", 390], ["silver", 320]] as const) {
  test(`all 16 demo pages fit ${design} at ${width}px`, async ({ page }) => {
    test.setTimeout(60_000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(value => localStorage.setItem("minimalrouter:design", value), design);
    await page.goto("/");
    await expect(page.locator("html")).toHaveAttribute("data-design", design);
    for (const place of places) {
      for (const [index, [id, name]] of place.pages.entries()) {
        await test.step(name, async () => {
          const nav = index ? "main .hz-title" : "nav[aria-label='Router places']";
          await page.locator(nav + ' a[href="#' + id + '"]').click();
          await expect(page.locator("#" + id + " #dashboard-title")).toContainText(name);
          await expect(page.locator("#" + id + " .hz-scene")).toBeVisible();
          await expect(page.locator("#" + id + " .hz-page")).toBeVisible();
          if (id === "dns-activity") await expect(page.locator("#dns-sites .hz-pager")).toBeVisible();
          await page.evaluate(() => document.fonts.ready.then(() => undefined));
          await fits(page);
        });
      }
    }
    expect(errors).toEqual([]);
  });
}

test("traffic history stays empty after deletion and immediate reactivation", async ({ page }) => {
  await page.goto("/#traffic");
  const counter = page.getByRole("switch", { name: "Count traffic per device" });
  const rows = page.locator("#month-devices tbody tr");
  await expect(rows.first()).toBeVisible();
  await counter.click();
  await page.locator("[data-mr-confirm-cancel]").click();
  await expect(counter).toBeChecked();
  await expect(rows.first()).toBeVisible();
  await acceptConfirms(page);
  await counter.click();
  await expect(counter).not.toBeChecked();
  await page.getByRole("button", { name: "Start counting" }).click();
  await expect(counter).toBeChecked();
  await expect(page.getByText("Counting has just begun")).toBeVisible();
  await expect(rows).toHaveCount(0);
});
