import { expect, test, type Page, type Route } from "@playwright/test";
import { CONFIG, GW_SETTINGS, GW_SUMMARY, HEALTH, SYSTEM } from "./fixtures/router";

async function router(page: Page) {
  const state = {
    config: structuredClone(CONFIG),
    writes: [] as (typeof CONFIG)[],
    recovery: false, unavailable: false, target: "1.1.1.1",
    reads: new Map<string, number>(),
  };
  await page.addInitScript(() => localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now())));
  await page.route("**/api/v1/**", route => {
    const req = route.request();
    const path = new URL(req.url()).pathname.slice("/api/v1/".length);
    if (req.method() === "GET") state.reads.set(path, (state.reads.get(path) ?? 0) + 1);
    if (state.unavailable && ["system", "gateway/settings"].includes(path)) {
      return route.fulfill({ status: 503, json: {} });
    }
    if (path === "config" && req.method() === "PUT") {
      const candidate = req.postDataJSON();
      state.writes.push(candidate);
      state.config = { ...candidate, revision: candidate.revision + 1 };
      return route.fulfill({ json: { state: "Committed" } });
    }
    const responses: Record<string, unknown> = {
      "auth/session": { authenticated: true, csrf_token: "test" },
      config: state.config, "config/preview": { changes: ["Edit settings"], risk: "low" },
      system: { ...SYSTEM, recovery_required: state.recovery }, health: HEALTH,
      "gateway/settings": { ...GW_SETTINGS, targets: [state.target, "9.9.9.9"] },
      "gateway/summary": GW_SUMMARY, "transactions/pending": { pending: false },
      "devices/pauses": { pauses: [] }, snapshots: [], "startup/boots": { boots: [] },
      "dns-activity/alerts/summary": { available: true, enabled: true, new_count: 2, total: 2,
        sources: [], collection: { state: "active" } },
      "recovery/status": { revision: 42, generated_at: new Date().toISOString(), retention: {} },
    };
    return route.fulfill({ json: responses[path] ?? {} });
  });
  return state;
}

test("a failed status poll keeps recovery visible and preserves the monitoring draft", async ({ page }) => {
  await page.clock.install();
  const server = await router(page);
  server.recovery = true;
  await page.goto("/#gateway");
  const reconcile = page.getByRole("button", { name: "Reconcile now" });
  await expect(reconcile).toBeVisible();
  await page.getByRole("button", { name: "Edit targets" }).click();
  const target = page.getByLabel("Primary public IPv4");
  await target.fill("8.8.8.8");
  server.unavailable = true;
  await page.clock.fastForward(31_000);
  await expect(page.getByText(/Live data unavailable: system status/)).toBeVisible();
  await expect(reconcile).toBeVisible();
  await expect(page.locator(".hz-sync")).toContainText("Out of date");
  await expect(target).toBeDisabled();
  await expect(target).toHaveValue("8.8.8.8");
  server.unavailable = false;
  await page.clock.fastForward(31_000);
  await expect(target).toBeEnabled();
  await expect(target).toHaveValue("8.8.8.8");
  server.target = "8.8.4.4";
  await page.clock.fastForward(31_000);
  await expect(page.getByText(/These settings changed in another session/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Save targets" })).toBeDisabled();
  await page.getByRole("button", { name: "Load current settings" }).click();
  await expect(target).toHaveValue(server.target);
});

test("search shortcuts and hash navigation protect unsaved network settings", async ({ page }) => {
  await router(page);
  await page.goto("/#network");
  await expect(page.locator("#dashboard-title")).toBeVisible();
  await page.keyboard.press("Control+k");
  const search = page.getByLabel("Search pages and settings");
  await expect(search).toBeFocused();
  await search.press("Enter");
  await expect(search).toBeVisible();
  const matches = page.locator(".hz-results button");
  for (const [term, expected] of Object.entries({
    lease: "Devices & reservations", static: "Devices & reservations", ddns: "DynDNS",
    noip: "DynDNS", totp: "Security", logout: "Account", wifi: "Wi-Fi AP",
  })) {
    await search.fill(term);
    await expect(matches.first()).toContainText(expected);
    if (term === "lease") await expect(matches).toHaveCount(1);
  }
  await search.press("Escape");
  await page.getByRole("button", { name: "Change Automatic addresses" }).click();
  const lease = page.getByLabel("Lease time", { exact: true });
  await lease.fill("6");
  await page.keyboard.press("Control+k");
  await expect(search).toBeHidden();
  await expect(lease).toHaveValue("6");
  await page.keyboard.press("Escape");
  const cancel = page.locator("[data-mr-confirm-cancel]");
  await expect(cancel).toBeFocused();
  await cancel.click();
  await expect(lease).toHaveValue("6");
  await page.evaluate(() => { location.hash = "#wifi"; });
  await cancel.click();
  await expect(page).toHaveURL(/#network$/);
  await expect(lease).toHaveValue("6");
  await page.evaluate(() => { location.hash = "#wifi"; });
  await page.locator("[data-mr-confirm-accept]").click();
  await expect(page.locator("#dashboard-title")).toBeFocused();
  await expect(page).toHaveURL(/#wifi$/);
});

test("a trusted network addition includes another administrator's latest change", async ({ page }) => {
  const server = await router(page);
  server.config.system.management_access = "wireguard_only";
  await page.goto("/#security");
  await expect(page.getByText("WireGuard only", { exact: true }).first()).toBeVisible();
  await page.locator("#sec-trusted").getByLabel("Network", { exact: true }).fill("172.16.0.0/24");
  server.config.revision++;
  server.config.trusted_networks.push("10.8.0.0/24");
  await page.getByRole("button", { name: "Add network" }).click();
  await page.locator("[data-mr-confirm-accept]").click();
  await expect.poll(() => server.writes.length).toBe(1);
  expect(server.writes[0].revision).toBe(43);
  expect(server.writes[0].trusted_networks).toEqual(["192.168.1.0/24", "10.8.0.0/24", "172.16.0.0/24"]);
});

test("QoS protects a draft until discarded and enabling it uses only saved limits", async ({ page }) => {
  const server = await router(page);
  await page.goto("/#qos");
  const open = page.getByRole("button", { name: "Change Limits" });
  await open.click();
  const limit = page.getByLabel("Download limit (Mbps)");
  await limit.fill("789");
  const enable = page.getByRole("switch", { name: "Enable QoS" });
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.locator("[data-mr-confirm-cancel]").click();
  await expect(limit).toHaveValue("789");
  expect(server.writes).toHaveLength(0);
  await page.keyboard.press("Escape");
  await page.locator("[data-mr-confirm-accept]").click();
  await enable.click();
  await page.locator("[data-mr-confirm-accept]").click();
  await expect(enable).toBeChecked();
  await open.click();
  await expect(limit).toHaveValue(String(CONFIG.qos.download_limit_mbps));
  expect(server.writes[0].qos).toEqual({ ...CONFIG.qos, enabled: true });
});

for (const [section, endpoint, delay] of [["logs", "startup/boots", 60], ["recovery", "recovery/status", 30]] as const) {
  test(`${section} defers idle refreshes and resumes at the expected interval`, async ({ page }) => {
    await page.clock.install();
    const server = await router(page);
    await page.goto("/#" + section);
    await expect.poll(() => server.reads.get(endpoint)).toBe(1);
    await expect(page.getByText(section === "logs" ? "No start has been recorded yet." : "No backup yet", { exact: true })).toBeVisible();
    await page.clock.fastForward((delay - 2) * 1000);
    expect(server.reads.get(endpoint)).toBe(1);
    await page.clock.fastForward(4_000);
    await expect.poll(() => server.reads.get(endpoint)).toBe(2);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const updateReads = server.reads.get("firmware/status");
    await page.clock.fastForward(65_000);
    expect(server.reads.get(endpoint)).toBe(2);
    expect(server.reads.get("firmware/status")).toBe(updateReads);
    await page.evaluate(() => {
      Reflect.deleteProperty(document, "hidden");
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => server.reads.get(endpoint)).toBe(3);
  });
}

test("recovery takes priority over DNS alerts after a legacy theme is retired", async ({ page }) => {
  const server = await router(page);
  server.recovery = true;
  await page.addInitScript(() => localStorage.setItem("minimalrouter:design", "studio"));
  await page.goto("/#overview");
  await expect(page.getByRole("button", { name: "Reconcile now" })).toBeVisible();
  await expect(page.getByText("All clear.")).toHaveCount(0);
  const bell = page.getByRole("button", { name: /Notifications:/ });
  await expect(bell).toHaveAccessibleName(/Recovery required.*2 new DNS risk alerts/);
  await bell.click();
  const alerts = page.locator("#notification-list a");
  await expect(alerts.first()).toContainText("Recovery required");
  await expect(alerts.last()).toContainText("2 new DNS risk alerts");
  await alerts.first().click();
  await expect(page).toHaveURL(/#recovery$/);
});

test("a late firmware poll cannot revert a release channel or clear a check error", async ({ page, isMobile }) => {
  await page.clock.install();
  await router(page);
  let late: Route | undefined;
  let reads = 0;
  const stable = { channel: "stable", current_version: "1.0" };
  await page.route("**/api/v1/firmware/status", route => {
    if (++reads === 2) { late = route; return; }
    return route.fulfill({ json: stable });
  });
  await page.route("**/api/v1/firmware/channel", route => route.fulfill({ json: { channel: "beta" } }));
  await page.route("**/api/v1/firmware/check", route => route.fulfill({ status: 429, json: { channel: "beta" } }));
  await page.goto("/#network");
  const opener = page.locator("footer.hz-footer button");
  await opener.click();
  await expect(page.getByLabel("Stable releases only")).toBeChecked();
  await page.clock.fastForward(61_000);
  await expect.poll(() => !!late).toBe(true);
  const beta = page.getByLabel("Include Beta releases");
  await beta.click();
  const error = page.getByText(/A release check ran a moment ago/);
  await expect(error).toBeVisible();
  await late!.fulfill({ json: stable });
  await page.clock.fastForward(500);
  await expect(beta).toBeChecked();
  await expect(error).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(beta).toBeHidden();
  if (!isMobile) await expect(opener).toBeFocused();
});

for (const [section, card, field, draft, remote, update] of [
  ["cloudflare", "Set up Name and provider", "Hostname", "draft.example.org", "new.example.org", (c: typeof CONFIG) => { c.cloudflare.domain = "new.example.org"; }],
  ["wifi", "Change Name", "Name of the network (SSID)", "Draft", "New", (c: typeof CONFIG) => { c.wifi.ssid = "New"; }],
  ["squid", "Change Port and sign-in", "Username", "draft", "other", (c: typeof CONFIG) => { c.squid_proxy.username = "other"; }],
  ["wireguard", "Set up Outbound tunnel", "Remote endpoint", "draft.example.org:1234", "new.example.org:1234", (c: typeof CONFIG) => { c.wg_client.endpoint = "new.example.org:1234"; }],
  ["qos", "Change Limits", "Download limit (Mbps)", "80", "90", (c: typeof CONFIG) => { c.qos.download_limit_mbps = 90; }],
] as const) {
  test(`a concurrent edit preserves the ${section} draft until explicitly reloaded`, async ({ page }) => {
    await page.clock.install();
    const state = await router(page);
    await page.goto("/#" + section);
    await page.getByRole("button", { name: card, exact: true }).click();
    const input = page.getByRole("dialog").getByLabel(field, { exact: true });
    const form = page.getByRole("dialog").locator("form");
    const original = await input.inputValue();
    await input.fill(draft);
    await expect(form).toHaveAttribute("data-unsaved", "true");
    state.config.revision++;
    update(state.config);
    const reload = form.getByRole("button", { name: "Load current settings" });
    await expect.poll(async () => {
      await page.clock.fastForward(31000);
      return reload.isVisible();
    }).toBe(true);
    await expect(input).toHaveValue(draft);
    await expect(form.getByRole("alert")).toContainText("another session");
    await expect(form.locator('button[type="submit"]')).toBeDisabled();
    await reload.click();
    await expect(input).toHaveValue(remote);
    await expect(reload).toHaveCount(0);
    state.config = { ...structuredClone(CONFIG), revision: state.config.revision + 1 };
    await expect.poll(async () => {
      await page.clock.fastForward(31000);
      return input.inputValue();
    }).toBe(original);
    expect(state.writes).toHaveLength(0);
  });
}
