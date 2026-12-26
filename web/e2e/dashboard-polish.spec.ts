import { networkFixture } from "./fixtures/network";
import { expect, test, type Page } from "@playwright/test";
import { CONFIG, SYSTEM, HEALTH, GW_SUMMARY, GW_SETTINGS } from "./fixtures/router";
test.setTimeout(90_000);

async function stub(page: Page) {
  const writes: string[] = [];
  const boot = { id: "boot", started_at: new Date().toISOString(), completed: true, status: "ready", readiness: { management_seconds: 2, pppoe_seconds: 4, dns_seconds: 5, internet_seconds: 6, wireguard_seconds: 7 }, events: [{ offset_seconds: 1, kind: "routerd", message: "Started" }], samples: [] };
  const leases = Array.from({ length: 20 }, (_, i) => ({ hostname: i === 0 ? "Example-Notebook-Pro" : "Device-" + i, mac: `02:00:00:00:00:${String(i).padStart(2, "0")}`, ip_address: `192.168.1.${i + 10}`, expires_at: Math.floor(Date.now() / 1000) + 3600 }));
  await page.route("**/api/v1/**", async route => {
    const req = route.request(), p = new URL(req.url()).pathname;
    if (req.method() !== "GET") writes.push(p);
    const data: Record<string, unknown> = {
      "/api/v1/auth/session": { authenticated: true, csrf_token: "test", totp_enabled: false },
      "/api/v1/config": { ...CONFIG, accounting: { enabled: true, retention_months: 13 }, dhcp: { ...CONFIG.dhcp, static_leases: leases.slice(0, 4).map((x, i) => ({ ...x, id: "lease-" + i })) } },
      "/api/v1/system": { ...SYSTEM, runtime: { ...SYSTEM.runtime, dhcp_leases: leases } },
      "/api/v1/health": HEALTH, "/api/v1/gateway/summary": GW_SUMMARY, "/api/v1/gateway/settings": GW_SETTINGS,
      "/api/v1/gateway/history": { points: [{ timestamp: new Date().toISOString(), latency_ms: 5, packet_loss_percent: 0 }] },
      "/api/v1/gateway/insights": { available: true, sampled_hours: 720, samples: 86400, uptime_percent: 99.99, outages: 1, public_ip_changes: Array.from({ length: 40 }, (_, i) => ({ timestamp: new Date(Date.now() - i * 60000).toISOString(), old_ip: `198.51.100.${i}`, new_ip: `203.0.113.${i}` })) },
      "/api/v1/startup/boots": { boots: [boot] },
      "/api/v1/startup/boots/boot": { boot, status: boot.status },
      "/api/v1/audit/events": { events: Array.from({ length: 70 }, (_, i) => ({ id: "event-" + i, timestamp: new Date().toISOString(), event_type: "auth.login_succeeded", actor: "192.168.1.14", details: { mode: "administrator" } })), matching_count: 70 },
      "/api/v1/snapshots": { snapshots: [] }, "/api/v1/devices/pauses": { pauses: [] },
    };
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(data[p] ?? networkFixture(p, CONFIG, leases) ?? {}) });
  });
  return writes;
}

for (const design of ["horizon", "silver"]) for (const mode of ["light", "dark"]) for (const width of [390, 1440, 2560]) {
  test(`${design} ${mode} ${width}: scroll surfaces, compact panels and page alignment`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.addInitScript(({ design, mode }) => { localStorage.setItem("minimalrouter:design", design); localStorage.setItem("minimalrouter:theme", mode); localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now())); }, { design, mode });
    const writes = await stub(page); const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
    await page.goto("/#gateway");
    await page.getByRole("button", { name: "Show changes Public address", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Public address" });
    await expect(dialog.getByRole("list", { name: "Public IP address changes" }).locator("> li")).toHaveCount(40);
    const body = dialog.locator(".hz-dialog-body");
    expect(await body.evaluate(e => e.scrollHeight > e.clientHeight)).toBe(true);
    expect((await dialog.boundingBox())!.height).toBeLessThanOrEqual(1000);
    await body.evaluate(e => { e.scrollTop = 200; });
    expect(await body.evaluate(e => e.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press("Escape");

    for (const route of ["overview", "gateway", "network", "firewall", "security", "dns-filter", "qos", "wireguard", "cloudflare", "wifi", "traffic", "dns-activity", "squid", "recovery", "logs", "about"]) {
      await page.goto("/#" + route);
      await expect(page.locator(".hz-app")).toBeVisible();
      await expect(page.locator(`#${route}`)).toBeVisible();
      await expect(page.locator("#dashboard-title")).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), route + " overflow").toBeLessThanOrEqual(1);
    }

    await page.goto("/#overview");
    await expect(page.locator("#boot-activity .hz-boot > li")).toHaveCount(6);
    await page.goto("/#logs");
    const logRegion = page.getByRole("region", { name: "Events in the log" });
    await expect(logRegion).toBeVisible();
    await page.goto("/#firewall");
    await expect(page.locator("#firewall-suggestions .hz-tile")).toHaveCount(10);
    expect(await page.locator("#firewall-suggestions .hz-tiles").evaluate(e => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    await page.goto("/#security");
    await expect(page.getByRole("button", { name: "Set up two-factor sign-in" })).toBeVisible();
    await page.goto("/#network");
    await expect(page.locator("#network-devices")).toContainText("20 devices");
    expect(await page.locator("#network-devices .hz-table").evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    expect(writes).toEqual([]); expect(errors).toEqual([]);
  });
}
