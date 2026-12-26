import { expect, test, type Page, type Route } from "@playwright/test";

const CONFIG = {
  revision: 42,
  updated_at: new Date().toISOString(),
  system: { hostname: "minimalrouter", domain: "lan", https_enabled: true, https_port: 8443, management_access: "lan_and_wireguard" },
  wan: { interface: "eth0", enabled: true, username: "isp", mtu: 1492 },
  lan: { interface: "eth1", ip_address: "192.168.1.1", netmask: "255.255.255.0", cidr: "192.168.1.1/24" },
  dhcp: { enabled: true, dns_enabled: false, range_start: "192.168.1.100", range_end: "192.168.1.200", lease_time: "12h", dns_servers: ["1.1.1.1"], static_leases: [] },
  dns: { records: [] },
  firewall: { default_wan_input_policy: "deny", wan_ingress_mode: "wireguard_only", stateful_firewall: true, port_forwards: [], custom_rules: [] },
  wireguard: { enabled: true, interface: "wg0", listen_port: 51820, address: "10.8.0.1/24", peers: [] },
  wg_client: { enabled: false, interface: "wg1", address: "", public_key: "", endpoint: "", allowed_ips: [], persistent_keepalive: 25 },
  cloudflare: { ddns_enabled: false, ddns_provider: "noip", domain: "", tunnel_enabled: false },
  squid_proxy: { enabled: false, port: 3128, username: "proxyadmin", restricted_ips: [] },
  adguard: { enabled: false, blocklist_url: "", last_updated: "Never", device_profiles: [] },
  qos: { enabled: false, algorithm: "cake", download_limit_mbps: 100, upload_limit_mbps: 20 },
  accounting: { enabled: false, retention_months: 13 },
  wifi: { enabled: false, interface: "wlan0", ssid: "MinimalRouter-Home", band: "5ghz", channel: 36, hide_ssid: false },
  trusted_networks: ["192.168.1.0/24"],
};

function systemStatus(overrides: Record<string, unknown> = {}) {
  return {
    status: "Connected",
    version: "v0.6.0-beta",
    revision: 42,
    update_trust_configured: true,
    recovery_required: false,
    ...overrides,
    runtime: {
      available: true,
      wan_connected: true,
      public_ip: "203.0.113.9",
      uptime_seconds: 90000,
      cpu_count: 2,
      cpu_load_percent: 4,
      memory_used_bytes: 180_000_000,
      memory_total_bytes: 1_000_000_000,
      disk_used_bytes: 2_000_000_000,
      disk_total_bytes: 8_000_000_000,
      storage: {
        available: true,
        total_bytes: 8_000_000_000,
        used_bytes: 2_000_000_000,
        free_bytes: 6_000_000_000,
        usage_percent: 25,
        level: "normal",
        nonessential_writes_allowed: true,
        durable_writes_allowed: true,
      },
      time_synchronized: true,
      conntrack_count: 120,
      conntrack_max: 131072,
      dhcp_leases: [],
      rx_bytes: 1000,
      tx_bytes: 500,
      ...(overrides.runtime as Record<string, unknown> ?? {}),
    },
  };
}

function health(state: string, checks: Array<{ id: string; label: string; state: string; summary: string }>) {
  return { state, headline: `Aggregate state: ${state}`, checks, generated_at: new Date().toISOString() };
}

const HEALTHY_CHECKS = [
  { id: "dns_dhcp", label: "DNS and DHCP", state: "healthy", summary: "dnsmasq is serving" },
  { id: "storage", label: "Storage", state: "healthy", summary: "25% used" },
];

async function stubApi(page: Page, options: {
  system?: Record<string, unknown>;
  healthBody?: unknown;
  healthStatus?: number;
} = {}) {
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

  await page.route("**/api/v1/**", route => json(route, {}, 503));
  await page.route("**/api/v1/auth/session", (route) => json(route, { authenticated: true, csrf_token: "test" }));
  await page.route("**/api/v1/setup/status", (route) => json(route, { first_run: false }));
  await page.route("**/api/v1/config", (route) => json(route, CONFIG));
  await page.route("**/api/v1/system", (route) => json(route, options.system ?? systemStatus()));
  await page.route("**/api/v1/system?view=bandwidth", (route) => json(route, options.system ?? systemStatus()));
  await page.route("**/api/v1/gateway/summary", (route) =>
    json(route, { available: true, enabled: true, state: "healthy", link: { connected: true, interface: "ppp0" }, packet_loss_percent: 0, pppoe_uptime_seconds: 3600, reconnects_1h: 0, reconnects_24h: 0 }));
  await page.route("**/api/v1/gateway/settings", (route) => json(route, { enabled: true, targets: ["1.1.1.1", "8.8.8.8"], interval_seconds: 30 }));
  await page.route("**/api/v1/gateway/history**", (route) => json(route, { window: "1h", points: [] }));
  await page.route("**/api/v1/gateway/insights", (route) => json(route, { available: true, sampled_hours: 0, uptime_percent: 0, outages: 0 }));
  await page.route("**/api/v1/snapshots", (route) => json(route, []));
  await page.route("**/api/v1/transactions/pending", (route) => json(route, {}));
  await page.route("**/api/v1/audit/events**", (route) => json(route, { events: [] }));
  await page.route("**/api/v1/accounting**", (route) => json(route, { available: true, enabled: false, months: [], updated_at: new Date().toISOString() }));
  await page.route("**/api/v1/health", (route) => {
    if (options.healthStatus && options.healthStatus >= 400) {
      return route.fulfill({ status: options.healthStatus, contentType: "application/json", body: "{}" });
    }
    return json(route, options.healthBody ?? health("healthy", HEALTHY_CHECKS));
  });
}

test("Overview renders the appliance health checks from /api/v1/health", async ({ page }) => {
  await stubApi(page);
  await page.goto("/");
  const section = page.getByRole("region", { name: "Health checks", exact: true });
  await expect(section).toBeVisible();
  await expect(section).toContainText("All systems normal");
  await expect(section).toContainText("All 2 checks pass");
});

test("boot activity retries an unavailable capture, follows live progress and stops when complete", async ({ page }) => {
  await page.clock.install();
  await stubApi(page);
  let requests = 0;
  await page.route("**/api/v1/startup/boots", route => {
    requests++;
    if (requests === 1) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ json: { boots: [{ id: "latest", completed: requests >= 3, readiness: {} }] } });
  });
  await page.goto("/");
  const boot = page.locator("#boot-activity");
  await expect(boot).toContainText("Start-up readings are unavailable.");
  await page.clock.fastForward(10_000);
  expect(requests).toBe(1);
  await page.clock.fastForward(21_000);
  await expect(boot).toContainText("Starting now");
  await page.clock.fastForward(3100);
  await expect(boot).toContainText("Finished");
  await page.clock.fastForward(60_000);
  expect(requests).toBe(3);
});

test("a degraded DNS check turns the DNS service away from green", async ({ page }) => {
  await stubApi(page, {
    healthBody: health("degraded", [
      { id: "dns_dhcp", label: "DNS and DHCP", state: "degraded", summary: "dnsmasq is not responding" },
      { id: "storage", label: "Storage", state: "healthy", summary: "25% used" },
    ]),
  });
  await page.goto("/");
  const dnsRow = page.getByRole("list", { name: "Router service status" }).locator("li", { hasText: /^DNS/ }).first();
  await expect(dnsRow).toBeVisible();
  await expect(dnsRow.locator(".hz-state")).not.toHaveClass(/is-good/);
  await expect(page.getByRole("region", { name: "Health checks", exact: true })).toContainText("Degraded");
  await expect(page.locator("#dashboard-title")).toContainText("Online");
  await expect(page.locator("#overview .hz-scene")).toContainText("One check needs attention.");
});

test("an unreachable health endpoint reports unknown rather than healthy", async ({ page }) => {
  await stubApi(page, { healthStatus: 503 });
  await page.goto("/");
  const banner = page.getByRole("region", { name: "Health checks", exact: true });
  await expect(banner).toContainText("Appliance health unavailable");
  await expect(banner).not.toContainText("All systems normal");
  await expect(page.locator("#dashboard-title")).toContainText("Online");
  await expect(page.locator("#overview .hz-scene")).toContainText("Some checks could not be read");
});

test("a health payload without checks reads as unavailable and never blanks the dashboard", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await stubApi(page, { healthBody: { state: "healthy", headline: "Aggregate state: healthy" } });
  await page.goto("/");
  const banner = page.getByRole("region", { name: "Health checks", exact: true });
  await expect(banner).toContainText("Appliance health unavailable");
  await expect(banner).not.toContainText("All systems normal");
  await expect(page.locator(".hz-app")).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test("critical storage pressure is surfaced before saves start failing", async ({ page }) => {
  await stubApi(page, {
    system: systemStatus({
      runtime: {
        disk_used_bytes: 7_600_000_000,
        disk_total_bytes: 8_000_000_000,
        storage: {
          available: true,
          total_bytes: 8_000_000_000,
          used_bytes: 7_600_000_000,
          free_bytes: 400_000_000,
          usage_percent: 95,
          level: "critical",
          nonessential_writes_allowed: false,
          durable_writes_allowed: false,
        },
      },
    }),
  });
  await page.goto("/");
  await expect(page.getByText(/Storage critical/)).toBeVisible();
  await expect(page.getByRole("list", { name: "Router service status" })).toContainText("95% used");
});

test("recovery state is shown and the notification bell reports real alerts", async ({ page }) => {
  await stubApi(page, {
    system: systemStatus({ recovery_required: true, recovery_reason: "boot reconciliation was not verified" }),
    healthBody: health("recovery_required", [
      { id: "transaction", label: "Configuration state", state: "recovery_required", summary: "canonical reconciliation is required" },
      { id: "dns_dhcp", label: "DNS and DHCP", state: "healthy", summary: "dnsmasq is serving" },
    ]),
  });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Health checks", exact: true })).toContainText("Recovery required");
  const bell = page.getByRole("button", { name: /Notifications/ });
  await bell.click();
  await expect(page.getByRole("status", { name: "Notifications" })).toContainText("Recovery required");
});

test("healthy checks verify the hero and a disabled firewall does not imply a disconnected WAN", async ({ page }) => {
  await stubApi(page);
  await page.goto("/");
  await expect(page.locator("#dashboard-title")).toContainText("Online");
  await expect(page.locator("#overview .hz-scene")).toContainText("The connection, the firewall and every health check are in order.");
  await page.route("**/api/v1/config", route => route.fulfill({ json: { ...CONFIG, firewall: { ...CONFIG.firewall, stateful_firewall: false } } }));
  await page.reload();
  await expect(page.locator("#dashboard-title")).toContainText("Online");
  await expect(page.locator("#overview .hz-scene")).toContainText("The connection works, but the firewall is off.");
});

test("availability shows measured coverage and clears stale results after a failed refresh", async ({ page }) => {
  await page.clock.install();
  await stubApi(page);
  let failed = false;
  await page.route("**/api/v1/gateway/insights", route => route.fulfill({ status: failed ? 503 : 200,
    json: { available: true, sampled_hours: 3, uptime_percent: 98.75, outages: 1 } }));
  await page.goto("/");
  const facts = page.locator("#overview .hz-facts");
  await expect(facts).toContainText("98.75%");
  await expect(facts).toContainText("3h sampled, 1 outage");
  failed = true;
  await page.clock.fastForward(31_000);
  await expect(facts).toContainText("Unavailable");
  await expect(facts).not.toContainText("98.75%");
});

test("malformed availability cannot crash the overview", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await stubApi(page);
  await page.route("**/api/v1/gateway/insights", route => route.fulfill({ json: { available: true, sampled_hours: 24 } }));
  await page.goto("/");
  await expect(page.locator("#overview .hz-facts")).toContainText("Unavailable");
  await expect(page.locator("#dashboard-title")).toBeVisible();
  expect(errors).toEqual([]);
});

test("missing telemetry is unavailable rather than zero usage or zero loss", async ({ page }) => {
  await stubApi(page, { system: { ...systemStatus(), runtime: { available: false } } });
  await page.route("**/api/v1/gateway/summary", route => route.fulfill({ status: 503, json: {} }));
  await page.route("**/api/v1/gateway/history**", route => route.fulfill({ status: 503, json: {} }));
  await page.goto("/");
  await expect(page.locator("#dashboard-title")).toContainText("Checking the connection");
  await expect(page.getByRole("region", { name: "Connection", exact: true })).toContainText("Bandwidth readings are unavailable.");
  await expect(page.getByRole("region", { name: "This router", exact: true })).toContainText("Resource readings are unavailable.");
  await expect(page.getByRole("region", { name: "This router", exact: true }).locator("progress")).toHaveCount(0);
  await expect(page.locator("#overview .hz-facts")).toContainText("Unavailable");
  await expect(page.getByRole("region", { name: "Connection", exact: true })).toContainText("Gateway history is unavailable.");
});

async function openBandwidthPanel(page: Page) {
  const initial = page.waitForEvent("requestfinished", request => request.url().endsWith("/system?view=bandwidth"));
  await page.goto("/");
  await initial;
  const panel = page.getByRole("region", { name: "Connection", exact: true });
  await expect(panel).toContainText("Collecting live samples.");
  return panel;
}

test("bandwidth uses router sample intervals even when response times vary", async ({ page }) => {
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await stubApi(page);
  let time = 0, bytes = 0;
  await page.route("**/api/v1/system?view=bandwidth", route => route.fulfill({
    json: { runtime: { available: true, counter_interface: "eth0", sampled_at_ms: time, rx_bytes: bytes, tx_bytes: 0 } },
  }));
  const panel = await openBandwidthPanel(page);
  time = 4000;
  bytes = 5_000_000;
  await page.clock.runFor(5000);
  await expect(page.locator("#overview .hz-scene")).toContainText("10.0");
  time = 0;
  await page.clock.runFor(5000);
  await expect(panel).toContainText("Collecting live samples.");
});

test("bandwidth uses decimal Mbps, clears failed samples and resets after counter rollover", async ({ page }) => {
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));
  await stubApi(page);
  let bytes = 10_000_000;
  let fail = false;
  let source = "ppp0";
  let fullRequests = 0;
  await page.route("**/api/v1/system", route => {
    fullRequests++;
    return route.fulfill({ json: systemStatus() });
  });
  await page.route("**/api/v1/system?view=bandwidth", route => route.fulfill({ status: fail ? 503 : 200,
    json: { runtime: { available: true, counter_interface: source, rx_bytes: bytes, tx_bytes: bytes / 2 } } }));
  const panel = await openBandwidthPanel(page);
  await expect(page.locator("#dashboard-title")).toContainText("Online");
  await expect(page.locator("#overview .hz-scene")).toContainText("The connection, the firewall and every health check are in order.");
  bytes += 5_000_000;
  await page.clock.runFor(5_000);
  await expect(page.locator("#overview .hz-scene")).toContainText("8.0");
  await expect(page.locator("#overview .hz-scene")).toContainText("4.0");
  expect(fullRequests).toBe(1);
  fail = true;
  await page.clock.runFor(5_000);
  await expect(panel).toContainText("Bandwidth readings are unavailable.");
  await expect(page.locator("#overview .hz-scene")).not.toContainText("8.0");
  fail = false;
  bytes = 100;
  await page.clock.runFor(5_000);
  await expect(panel).toContainText("Collecting live samples.");
  bytes += 5_000_000;
  await page.clock.runFor(5_000);
  await expect(page.locator("#overview .hz-scene")).toContainText("8.0");
  bytes = 500_000_000;
  source = "eth0";
  await page.clock.runFor(5_000);
  await expect(panel).toContainText("Collecting live samples.");
  bytes += 5_000_000;
  await page.clock.runFor(5_000);
  await expect(page.locator("#overview .hz-scene")).toContainText("8.0");
  bytes = 0;
  await page.clock.runFor(5_000);
  await expect(panel).toContainText("Collecting live samples.");
  await expect(page.locator('#overview .hz-scene [aria-label="Live speed"]')).toHaveCount(0);
  await expect(page.locator("#overview .hz-scene")).toContainText("Measuring the live speed");
});

test("Overview speed test is manual, prevents duplicate requests and keeps the previous result on failure", async ({ page }) => {
  await stubApi(page);
  let calls = 0;
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/v1/qos/speedtest**", async route => {
    calls++;
    expect(route.request().method()).toBe("POST");
    expect(route.request().headers()["x-csrf-token"]).toBe("test");
    if (calls === 1) {
      await pending;
      await route.fulfill({ json: { download_mbps: 221.4, upload_mbps: 46.8 } });
    } else await route.fulfill({ status: 409, contentType: "text/plain", body: "A speed test is already running." });
  });
  await page.goto("/");
  const tile = page.locator(".hz-speed");
  await expect(tile.getByRole("button", { name: "Measure speed" })).toBeEnabled();
  expect(calls).toBe(0);
  await tile.getByRole("button", { name: "Measure speed" }).click();
  await expect(tile.getByRole("button", { name: "Testing" })).toBeDisabled();
  await expect.poll(() => calls).toBe(1);
  release();
  await expect(tile.locator("dd[aria-live]")).toHaveText("221 / 47");
  await tile.getByRole("button", { name: "Test again" }).click();
  await expect(tile.getByRole("alert")).toContainText("A speed test is already running.");
  await expect(tile.locator("dd[aria-live]")).toHaveText("221 / 47");
  await expect(tile.getByRole("button", { name: "Test again" })).toBeEnabled();
  expect(calls).toBe(2);
  await page.reload();
  await expect(tile.locator("dd[aria-live]")).toHaveText("221 / 47");
  expect(calls).toBe(2);
});

test("invalid speed measurements are rejected and a disconnected WAN disables measurement", async ({ page }) => {
  await stubApi(page);
  await page.route("**/api/v1/qos/speedtest**", route => route.fulfill({ json: { download_mbps: -1, upload_mbps: 0 } }));
  await page.goto("/");
  const tile = page.locator(".hz-speed");
  await tile.getByRole("button", { name: "Measure speed" }).click();
  await expect(tile.getByRole("alert")).toContainText("No valid speed measurement");
  await expect(tile.locator("dd[aria-live]")).toHaveText("Not measured");
  await page.route("**/api/v1/gateway/summary", route => route.fulfill({ json: { available: true, state: "offline", link: { connected: false } } }));
  await page.reload();
  await expect(tile.getByRole("button", { name: "Measure speed" })).toBeDisabled();
});

test("navigating away aborts an in-flight Overview speed test", async ({ page }) => {
  await stubApi(page);
  let requestStarted = false;
  let requestFailed = false;
  await page.route("**/api/v1/qos/speedtest**", async () => { requestStarted = true; });
  page.on("requestfailed", request => { if (request.url().includes("/qos/speedtest")) requestFailed = true; });
  await page.goto("/");
  await page.getByRole("button", { name: "Measure speed" }).click();
  await expect.poll(() => requestStarted).toBe(true);
  await page.goto("/#traffic");
  await expect.poll(() => requestFailed).toBe(true);
});

async function enableTraffic(page: Page) {
  await page.route("**/api/v1/config", route => route.fulfill({ json: { ...CONFIG, accounting: { enabled: true, retention_months: 13 } } }));
}

const TRAFFIC = {
  available: true, enabled: true, period: "today", collected_at: new Date().toISOString(),
  points: [{ start: new Date().toISOString(), samples: 1, rx_bytes: 4_000_000, tx_bytes: 2_000_100, total_bytes: 6_000_100 }],
  total_bytes: 6_000_100, rx_bytes: 4_000_000, tx_bytes: 2_000_100,
  devices: [
    { hostname: "Small device", address: "192.0.2.1", rx_bytes: 100, tx_bytes: 0, total_bytes: 100 },
    { hostname: "Second device", address: "192.0.2.2", rx_bytes: 2_000_000, tx_bytes: 0, total_bytes: 2_000_000 },
    { hostname: "Top device", address: "192.0.2.3", rx_bytes: 3_000_000, tx_bytes: 0, total_bytes: 3_000_000 },
    { hostname: "Third device", address: "192.0.2.4", rx_bytes: 1_000_000, tx_bytes: 0, total_bytes: 1_000_000 },
  ],
};

test("top traffic consumers sort measured bytes and clear failed refreshes", async ({ page }) => {
  await page.clock.install();
  await stubApi(page);
  await enableTraffic(page);
  let failed = false;
  await page.route("**/api/v1/accounting/insights**", route => route.fulfill({ status: failed ? 503 : 200, json: TRAFFIC }));
  await page.goto("/");
  const panel = page.getByRole("region", { name: "Traffic by device", exact: true });
  await expect(panel.locator("li")).toHaveCount(4);
  await expect(panel.locator("li button")).toHaveText(["Top device", "Second device", "Third device", "Small device"]);
  await expect(panel.getByRole("link", { name: "All traffic" })).toHaveAttribute("href", "#traffic");
  failed = true;
  await page.clock.fastForward(61_000);
  await expect(panel).toContainText("Traffic usage is unavailable.");
  await expect(panel.locator("li")).toHaveCount(0);
});

test("disabled accounting does not poll or fabricate top consumers", async ({ page }) => {
  await stubApi(page);
  let calls = 0;
  await page.route("**/api/v1/accounting/insights**", route => { calls++; return route.fulfill({ json: TRAFFIC }); });
  await page.goto("/");
  const panel = page.getByRole("region", { name: "Traffic by device", exact: true });
  await expect(panel).toContainText("Traffic accounting is off.");
  await expect(panel.getByRole("link", { name: "Turn on accounting" })).toHaveAttribute("href", "#traffic");
  expect(calls).toBe(0);
});

test("empty history and delayed collection remain explicit", async ({ page }) => {
  await stubApi(page);
  await enableTraffic(page);
  await page.route("**/api/v1/accounting/insights**", route => route.fulfill({ json: { ...TRAFFIC, points: [], devices: [] } }));
  await page.goto("/");
  const panel = page.getByRole("region", { name: "Traffic by device", exact: true });
  await expect(panel).toContainText("Waiting for the first traffic sample.");
  await expect(panel.locator("li")).toHaveCount(0);
  await page.route("**/api/v1/accounting/insights**", route => route.fulfill({ json: { ...TRAFFIC, collected_at: "2020-01-01T00:00:00Z" } }));
  await page.reload();
  await expect(panel).toContainText("Collection is delayed.");
});

test("warnings link directly to the matching settings and update warning opens the update dialog", async ({ page }) => {
  await stubApi(page, { healthBody: health("warning", [
    { id: "backup", label: "Encrypted backup", state: "warning", summary: "Backup overdue" },
    { id: "dns_dhcp", label: "DNS and DHCP", state: "degraded", summary: "Resolver unavailable" },
    { id: "wireguard", label: "WireGuard", state: "warning", summary: "Tunnel down" },
    { id: "update", label: "Updates", state: "warning", summary: "Update staged" },
  ]) });
  await page.goto("/");
  const banner = page.getByRole("region", { name: "Health checks", exact: true });
  await expect(banner.getByRole("link", { name: /Encrypted backup/ })).toHaveAttribute("href", "#recovery");
  await expect(banner.getByRole("link", { name: /WireGuard/ })).toHaveAttribute("href", "#wireguard");
  await banner.getByRole("button", { name: /Updates/ }).click();
  await expect(page.getByRole("dialog", { name: "Software update" })).toBeVisible();
  await page.keyboard.press("Escape");
  await banner.getByRole("link", { name: /DNS and DHCP/ }).click();
  await expect(page).toHaveURL(/#network$/);
  await expect(page.locator("#network")).toBeVisible();
});
