import { test, expect, type Page } from "@playwright/test";
import { CONFIG, SYSTEM, HEALTH, GW_SUMMARY, GW_SETTINGS } from "./fixtures/router";
import { acceptConfirms } from "./fixtures/confirm";

// Preset switches must remain visible and clickable before a review is opened.
async function routerFixture(page: Page) {
  const config = structuredClone(CONFIG);
  const writes: Array<{ path: string; body: unknown }> = [];
  await page.addInitScript(() => localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now())));
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && path === "/api/v1/config/preview") {
      return route.fulfill({ json: { changes: ["Firewall"], risk: "low", requires_confirmation: false } });
    }
    if (request.method() === "PUT" && path === "/api/v1/config") {
      const body = request.postDataJSON();
      writes.push({ path, body });
      Object.assign(config, body, { revision: config.revision + 1 });
      return route.fulfill({ json: { id: "tx-preset", state: "Committed" } });
    }
    const responses: Record<string, unknown> = {
      "/api/v1/auth/session": { authenticated: true, csrf_token: "test" }, "/api/v1/config": config,
      "/api/v1/system": SYSTEM, "/api/v1/health": HEALTH, "/api/v1/gateway/summary": GW_SUMMARY,
      "/api/v1/gateway/settings": GW_SETTINGS, "/api/v1/gateway/history": { points: [] }, "/api/v1/snapshots": [],
      "/api/v1/devices/pauses": { pauses: [] }, "/api/v1/audit/events": { events: [] },
    };
    return route.fulfill({ json: responses[path] ?? {} });
  });
  return writes;
}

for (const design of ["horizon", "silver"]) {
  test(`${design}: a suggested firewall rule can be ticked and turned on`, async ({ page }) => {

    await page.addInitScript((value) => localStorage.setItem("minimalrouter:design", value), design);
    const writes = await routerFixture(page);
    await acceptConfirms(page);
    await page.goto("/#firewall");

    const tick = page.getByRole("switch", { name: "Block Telnet", exact: true });
    await expect(tick).not.toBeChecked();
    const box = (await tick.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(14);
    expect(box.height).toBeGreaterThanOrEqual(14);
    const apply = page.getByRole("button", { name: "Review and apply" });
    await expect(apply).toBeHidden();
    await tick.click();
    await expect(tick).toBeChecked();
    expect(writes).toHaveLength(0);
    await apply.click();
    await expect.poll(() => writes.length).toBe(1);
    const rules = (writes[0].body as { firewall: { custom_rules: Array<{ protocol: string; dst_port: number; action: string }> } }).firewall.custom_rules;
    expect(rules).toContainEqual(expect.objectContaining({ protocol: "tcp", dst_port: 23, action: "deny" }));
  });
}
