import { expect, test, type Page } from "@playwright/test";
import { CONFIG, SYSTEM, HEALTH, GW_SUMMARY, GW_SETTINGS } from "./fixtures/router";

async function stub(page: Page) {
  const writes: Array<{ path: string; body: unknown }> = [];
  const windows: string[] = [];
  await page.addInitScript(() => localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now())));
  await page.route("**/api/v1/**", async route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    if (req.method() !== "GET") writes.push({ path: p, body: req.postData() ? req.postDataJSON() : null });
    const responses: Record<string, unknown> = {
      "/api/v1/auth/session": { authenticated: true, csrf_token: "test" }, "/api/v1/config": CONFIG, "/api/v1/system": SYSTEM, "/api/v1/health": HEALTH,
      "/api/v1/gateway/summary": { ...GW_SUMMARY, timestamp: new Date().toISOString() }, "/api/v1/gateway/settings": { ...GW_SETTINGS, targets: ["1.1.1.1", "8.8.8.8"] },
      "/api/v1/gateway/insights": { available: true, sampled_hours: 120, samples: 100, up_samples: 100, uptime_percent: 100, outages: 0, public_ip_changes: Array.from({ length: 20 }, (_, i) => ({ timestamp: new Date(Date.UTC(2026, 8, 8, i)).toISOString(), old_ip: `198.51.100.${i + 1}`, new_ip: `203.0.113.${i + 1}` })) },
      "/api/v1/gateway/diagnose": { overall: "healthy", cause: "none", checks: { pppoe: { ok: true, detail: "Connected" }, internet: { ok: true, detail: "Public targets replied" }, dns: { ok: true, detail: "Resolver replied" }, https: { ok: true, detail: "HTTPS reachable" } } },
      "/api/v1/gateway/probe": { ...GW_SUMMARY, timestamp: new Date().toISOString(), latency_ms: 42 },
      "/api/v1/gateway/recovery": { state: "armed", reason: "Watching the PPPoE link", updated_at: new Date().toISOString() },
      "/api/v1/gateway/events": { outages: [], recoveries: [], recovery_history_available: true },
      "/api/v1/snapshots": [], "/api/v1/devices/pauses": { pauses: [] },
    };
    if (p === "/api/v1/gateway/history") {
      windows.push(url.searchParams.get("window") || "");
      responses[p] = { points: [{ timestamp: new Date(Date.now() - 60000).toISOString(), latency_ms: 8, packet_loss_percent: 0 }, { timestamp: new Date(Date.now() - 30000).toISOString(), latency_ms: 10, packet_loss_percent: 0 }] };
    }
    await route.fulfill({ contentType: "application/json", body: JSON.stringify(responses[p] || {}) });
  });
  return { writes, windows };
}

for (const design of ["horizon", "silver"]) for (const mode of ["light", "dark"]) for (const width of [390, 1440]) {
  test(`${design} ${mode} ${width}: gateway cards pair and keep every control`, async ({ page }) => {
    await page.setViewportSize({ width, height: 1000 });
    await page.addInitScript(({ design, mode }) => { localStorage.setItem("minimalrouter:design", design); localStorage.setItem("minimalrouter:theme", mode); }, { design, mode });
    const state = await stub(page); const errors: string[] = []; page.on("pageerror", e => errors.push(e.message));
    await page.goto("/#gateway");
    await expect(page.getByRole("slider", { name: "Latency and packet loss history" })).toBeVisible();
    await expect(page.getByText("20 changes in the last 30 days")).toBeVisible();
    for (const name of ["Diagnose connection", "Reconnect WAN", "Restart DNS & DHCP", "Restart WireGuard", "Edit targets"])
      await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
    await expect(page.getByRole("switch", { name: "Watch the line" })).toBeChecked();

    await page.getByRole("button", { name: "Edit targets", exact: true }).click();
    const targetsDialog = page.getByRole("dialog", { name: "Targets" });
    await expect(targetsDialog.getByLabel("Primary public IPv4")).toHaveValue("1.1.1.1");
    await expect(targetsDialog.getByLabel("Secondary public IPv4")).toHaveValue("8.8.8.8");
    await expect(targetsDialog.getByLabel("Sample interval").locator("option")).toHaveCount(5);
    await page.keyboard.press("Escape");

    for (const period of ["1h", "7d", "30d", "24h"]) {
      await page.getByRole("button", { name: period, exact: true }).click();
      await expect(page.getByRole("button", { name: period, exact: true })).toHaveAttribute("aria-pressed", "true");
      await expect.poll(() => state.windows.includes(period)).toBe(true);
    }
    await page.getByRole("button", { name: "Diagnose connection", exact: true }).click();
    await expect(page.getByText("Internet path is healthy", { exact: true })).toBeVisible();
    await expect(page.locator("#gateway .hz-course ol > li")).toHaveCount(4);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
    expect(errors).toEqual([]); expect(state.writes.map(w => w.path)).toEqual(["/api/v1/gateway/diagnose"]);
  });
}

test("editing a target preserves the router's custom monitoring interval", async ({ page }) => {
  await stub(page);
  const settings = { enabled: true, targets: ["1.1.1.1", "8.8.8.8"], interval_seconds: 45 };
  await page.route("**/api/v1/gateway/settings", route => {
    if (route.request().method() === "PUT") Object.assign(settings, route.request().postDataJSON());
    return route.fulfill({ json: settings });
  });
  await page.goto("/#gateway");
  await page.getByRole("button", { name: "Edit targets", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Targets" });
  await expect(dialog.getByLabel("Sample interval")).toHaveValue("45");
  await dialog.getByLabel("Secondary public IPv4").fill("9.9.9.9");
  await dialog.getByRole("button", { name: "Save targets", exact: true }).click();
  await expect(page.getByText("Gateway monitoring settings applied.")).toBeVisible();
  expect(settings.interval_seconds).toBe(45);
  expect(settings.targets).toEqual(["1.1.1.1", "9.9.9.9"]);
});

test("unavailable gateway settings cannot be overwritten with defaults", async ({ page }) => {
  await stub(page);
  await page.route("**/api/v1/gateway/settings", route => route.fulfill({ status: 503, body: "unavailable" }));
  await page.goto("/#gateway");
  await expect(page.locator("#gateway-targets")).toContainText("Monitoring settings unavailable.");
  await expect(page.getByRole("button", { name: "Edit targets", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Check now", exact: true })).toBeDisabled();
});

test("invalid diagnostics stays on the page with a useful error", async ({ page }) => {
  await stub(page); await page.route("**/api/v1/gateway/diagnose", r => r.fulfill({ json: { state: "Committed" } }));
  const errors: string[] = []; page.on("pageerror", e => errors.push(e.message)); await page.goto("/#gateway");
  await page.getByRole("button", { name: "Diagnose connection", exact: true }).click();
  await expect(page.getByText(/Diagnostics returned an invalid response/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Diagnose connection", exact: true })).toBeEnabled(); expect(errors).toEqual([]);
});

test("missing and stale summaries never claim disabled or healthy", async ({ page }) => {
  await stub(page); await page.route("**/api/v1/gateway/summary", r => r.fulfill({ status: 503, body: "unavailable" })); await page.goto("/#gateway");
  await expect(page.locator("#gateway .hz-scene .hz-state")).toHaveText("Unavailable");
  await page.route("**/api/v1/gateway/summary", r => r.fulfill({ json: { ...GW_SUMMARY, available: true, timestamp: new Date(Date.now() - 3600000).toISOString() } })); await page.reload();
  await expect(page.locator("#gateway .hz-scene .hz-state")).toHaveText("Stale");
  await expect(page.locator("#gateway-targets")).toContainText("unavailable");
});

test("failed history window clears old chart and reports unavailable", async ({ page }) => {
  await stub(page); await page.goto("/#gateway");
  await expect(page.getByRole("slider", { name: "Latency and packet loss history" })).toBeVisible();
  await page.route("**/api/v1/gateway/history?window=1h", r => r.fulfill({ status: 503, body: "unavailable" }));
  await page.getByRole("button", { name: "1h", exact: true }).click();
  await expect(page.getByText(/History unavailable/)).toBeVisible();
  await expect(page.getByRole("slider", { name: "Latency and packet loss history" })).toHaveCount(0);
});

test("manual probe uses POST with CSRF and updates the measurement", async ({ page }) => {
  const state = await stub(page); await page.goto("/#gateway");
  const request = page.waitForRequest(r => r.url().endsWith("/gateway/probe"));
  await page.getByRole("button", { name: "Check now", exact: true }).click();
  const sent = await request;
  expect(sent.method()).toBe("POST"); expect(sent.headers()["x-csrf-token"]).toBe("test");
  await expect(page.locator("#gateway .hz-scene")).toContainText("42 ms");
  expect(state.writes.map(w => w.path)).toEqual(["/api/v1/gateway/probe"]);
});

test("target failures and diagnostic cause expose matching settings", async ({ page }) => {
  await stub(page);
  await page.route("**/api/v1/gateway/summary", r => r.fulfill({ json: { ...GW_SUMMARY, timestamp: new Date().toISOString(), targets: [{ target: "1.1.1.1", reachable: false, packets_sent: 4, packets_received: 0, packet_loss_percent: 100 }] } }));
  await page.route("**/api/v1/gateway/diagnose", r => r.fulfill({ json: { overall: "degraded", cause: "dns", checks: { pppoe: { ok: true, detail: "Connected" }, internet: { ok: true, detail: "Reachable" }, dns: { ok: false, detail: "DNS failed" }, https: { ok: false, detail: "HTTPS failed" } } } }));
  await page.goto("/#gateway");
  await expect(page.locator("#gateway-targets")).toContainText("No reply");
  await page.getByRole("button", { name: "Edit targets", exact: true }).click();
  await expect(page.getByLabel("Primary public IPv4")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Diagnose connection", exact: true }).click();
  await expect(page.locator('#gateway a[href="#network"]')).toBeVisible();
});

test("availability uses hours and histories distinguish failed loads", async ({ page }) => {
  await stub(page);
  await page.route("**/api/v1/gateway/insights", r => r.fulfill({ json: { available: true, sampled_hours: 2, samples: 120, uptime_percent: 100, outages: 0, public_ip_changes: [] } }));
  await page.route("**/api/v1/gateway/events", r => r.fulfill({ status: 503, body: "unavailable" }));
  await page.goto("/#gateway");
  await expect(page.locator("#gateway .hz-scene")).toContainText("2h 0m sampled");
  await page.getByRole("button", { name: "Show Interruptions", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Interruptions" })).toContainText("Event history unavailable.");
  await page.keyboard.press("Escape");
  await page.route("**/api/v1/gateway/insights", r => r.fulfill({ json: { available: true, sampled_hours: 2, uptime_percent: null } }));
  await page.reload();
  await expect(page.getByText("Changes are not known.")).toBeVisible();
});

test("chart places samples by timestamp and breaks lines across collection gaps", async ({ page }) => {
  await stub(page); const now = Date.now();
  await page.route("**/api/v1/gateway/history?window=1h", r => r.fulfill({ json: { points: [{ timestamp: new Date(now - 1200000).toISOString(), latency_ms: 8, packet_loss_percent: 0 }, { timestamp: new Date(now - 1140000).toISOString(), latency_ms: 10, packet_loss_percent: 0 }, { timestamp: new Date(now - 60000).toISOString(), latency_ms: 30, packet_loss_percent: 25 }] } }));
  await page.goto("/#gateway");
  await page.getByRole("button", { name: "1h", exact: true }).click();
  const slider = page.getByRole("slider", { name: "Latency and packet loss history" });
  await expect(slider).toBeVisible();
  // First two points form a connected segment, third point after an 18-minute gap is a separate dot.
  await expect(slider.locator(".hz-profile-line")).toHaveCount(1);
  await expect(slider.locator(".hz-profile-dot")).toHaveCount(1);
  await slider.press("Home");
  await expect(slider).toHaveAttribute("aria-valuetext", /Latency 8 ms/);
});

test("outage outcomes and recovery failure durations remain visible", async ({ page }) => {
  await stub(page); const now = new Date().toISOString();
  await page.route("**/api/v1/gateway/events", r => r.fulfill({ json: { outages: [{ started_at: now, last_observed_at: now, duration_seconds: 0, outcome: "unknown", partial: true }], recovery_history_available: true, recoveries: [{ id: "failure", timestamp: now, event_type: "gateway.auto_recovery_failed", details: { duration_seconds: "12" } }] } }));
  await page.route("**/api/v1/gateway/recovery", r => r.fulfill({ json: { state: "blocked", reason: "Configuration confirmation pending", updated_at: now } }));
  await page.goto("/#gateway");
  await expect(page.getByText("Configuration confirmation pending")).toBeVisible();
  await page.getByRole("button", { name: "Show Interruptions", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Interruptions" })).toContainText("Outcome unknown, measurement gap");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Details Automatic recovery", exact: true }).click();
  const rec = page.getByRole("dialog", { name: "Automatic recovery" });
  await expect(rec).toContainText("Automatic");
  await expect(rec).toContainText("Failed");
  await expect(rec).toContainText("Took 12s");
});
