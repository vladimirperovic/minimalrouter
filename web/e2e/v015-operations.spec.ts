import { networkFixture, type TestLease } from "./fixtures/network";
import { expect, test, type Page, type Route } from "@playwright/test";
import type { RouterConfig, StaticLease } from "../src/api-types";
import { acceptConfirms } from "./fixtures/confirm";

const NOW = new Date("2026-08-18T15:14:00Z");
const CURRENT_EPOCH = Math.floor(Date.now() / 1000);

const CONFIG = {
  revision: 42,
  updated_at: NOW.toISOString(),
  system: { hostname: "minimalrouter", domain: "lan", https_enabled: true, https_port: 8443, management_access: "lan_and_wireguard" },
  wan: { interface: "eth0", enabled: true, username: "isp", mtu: 1492 },
  lan: { interface: "eth1", ip_address: "192.168.1.1", netmask: "255.255.255.0", cidr: "192.168.1.1/24" },
  dhcp: { enabled: true, dns_enabled: true, range_start: "192.168.1.100", range_end: "192.168.1.200", lease_time: "12h", dns_servers: ["1.1.1.1"], static_leases: [] },
  dns: { records: [] },
  firewall: { default_wan_input_policy: "deny", wan_ingress_mode: "wireguard_only", stateful_firewall: true, port_forwards: [], custom_rules: [], extra_lans: [] },
  wireguard: { enabled: true, interface: "wg0", listen_port: 51820, address: "10.8.0.1/24", peers: [] },
  wg_client: { enabled: false, interface: "wg1", address: "", public_key: "", endpoint: "", allowed_ips: [], persistent_keepalive: 25 },
  cloudflare: { ddns_enabled: true, ddns_provider: "noip", domain: "router.example.net", tunnel_enabled: false },
  squid_proxy: { enabled: false, port: 3128, username: "proxyadmin", restricted_ips: [] },
  adguard: { enabled: false, blocklist_url: "", last_updated: "Never", device_profiles: [] },
  qos: { enabled: false, algorithm: "cake", download_limit_mbps: 100, upload_limit_mbps: 20 },
  accounting: { enabled: true, retention_months: 13 },
  wifi: { enabled: false, interface: "wlan0", ssid: "MinimalRouter-Home", band: "5ghz", channel: 36, hide_ssid: false },
  trusted_networks: ["192.168.1.0/24"],
};

const SYSTEM = {
  status: "Connected",
  revision: 42,
  runtime: {
    available: true,
    wan_connected: true,
    public_ip: "203.0.113.25",
    uptime_seconds: 90000,
    cpu_count: 2,
    cpu_load_percent: 4,
    memory_used_bytes: 180_000_000,
    memory_total_bytes: 1_000_000_000,
    disk_used_bytes: 2_000_000_000,
    disk_total_bytes: 8_000_000_000,
    time_synchronized: true,
    conntrack_count: 120,
    conntrack_max: 131072,
    rx_bytes: 1000,
    tx_bytes: 500,
    dhcp_leases: [
      { hostname: "Kids iPad", ip_address: "192.168.1.60", mac: "00:00:5e:00:53:13", expires_at: CURRENT_EPOCH + 21_500 },
    ],
  },
};

const ACCOUNTING = {
  available: true,
  enabled: true,
  updated_at: NOW.toISOString(),
  months: [
    { month: "2026-08", total_bytes: 19_800_000_000, devices: [
      { address: "192.168.1.60", hostname: "Kids iPad", mac: "00:00:5e:00:53:13", rx_bytes: 18_900_000_000, tx_bytes: 900_000_000, total_bytes: 19_800_000_000, last_seen_epoch: CURRENT_EPOCH - 60 },
    ] },
    { month: "2026-07", total_bytes: 1_000, devices: [] },
  ],
};

async function networkAPI(page: Page, getConfig: () => RouterConfig = () => CONFIG as RouterConfig, leases: TestLease[] = SYSTEM.runtime.dhcp_leases) {
  await page.route("**/api/v1/network/**", route => {
    const config = getConfig();
    const body = networkFixture(new URL(route.request().url()).pathname, config, leases);
    const result = body && "activity" in body ? { ...body, activity: {
      available: Boolean(config.accounting?.enabled), enabled: Boolean(config.accounting?.enabled),
      devices: config.accounting?.enabled ? ACCOUNTING.months[0].devices.map(item => ({ address: item.address, last_seen_epoch: item.last_seen_epoch, month_bytes: item.total_bytes, new_this_month: true })) : [],
    } } : body;
    return route.fulfill({ json: result ?? {} });
  });
}

async function stubDashboard(page: Page) {
  const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/api/v1/**", (route) => json(route, {}));
  await page.route("**/api/v1/auth/session", (route) => json(route, { authenticated: true, csrf_token: "test" }));
  await page.route("**/api/v1/setup/status", (route) => json(route, { first_run: false, is_configured: true }));
  await page.route("**/api/v1/config", (route) => json(route, CONFIG));
  await page.route("**/api/v1/system", (route) => json(route, SYSTEM));
  await page.route("**/api/v1/gateway/summary", (route) => json(route, { available: true, enabled: true, state: "healthy", link: { connected: true, interface: "ppp0", local_ip: "203.0.113.25" }, latency_ms: 18.4, jitter_ms: 2.1, packet_loss_percent: 0, pppoe_uptime_seconds: 86_400, reconnects_1h: 0, reconnects_24h: 0 }));
  await page.route("**/api/v1/gateway/settings", (route) => json(route, { enabled: true, targets: ["1.1.1.1", "8.8.8.8"], interval_seconds: 30 }));
  await page.route("**/api/v1/gateway/history**", (route) => json(route, { window: "1h", points: [] }));
  await page.route("**/api/v1/gateway/insights", (route) => json(route, {
    window_days: 30,
    available: true,
    sampled_hours: 720,
    samples: 86_400,
    up_samples: 86_374,
    uptime_percent: 99.9699,
    outages: 3,
    public_ip_changes: [{ timestamp: "2026-08-18T03:14:00Z", old_ip: "198.51.100.108", new_ip: "203.0.113.25" }],
  }));
  await page.route("**/api/v1/snapshots", (route) => json(route, []));
  await page.route("**/api/v1/transactions/pending", (route) => json(route, {}));
  await page.route("**/api/v1/health", (route) => json(route, { state: "healthy", headline: "healthy", checks: [], generated_at: NOW.toISOString() }));
  await page.route("**/api/v1/audit/events**", (route) => json(route, { events: [] }));
  await page.route("**/api/v1/accounting**", (route) => json(route, ACCOUNTING));
  await page.route("**/api/v1/devices/pauses", (route) => json(route, { pauses: [] }));
  await networkAPI(page);
  await page.route("**/api/v1/startup/boots", (route) => json(route, { boots: [{ id: "test-boot", started_at: NOW.toISOString(), completed: true, readiness: { management_seconds: 2, pppoe_seconds: 4, dns_seconds: 3, internet_seconds: 5, wireguard_seconds: 6 } }] }));
}

test("Gateway Health exposes measured availability, IP changes and fixed recovery actions", async ({ page }) => {
  await stubDashboard(page);
  let requestedAction = "";
  await page.route("**/api/v1/system/actions/*", async (route) => {
    requestedAction = new URL(route.request().url()).pathname.split("/").pop() || "";
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, action: requestedAction }) });
  });

  await page.goto("/#gateway");
  await expect(page.getByText("99.97%", { exact: true })).toBeVisible();
  await expect(page.locator("#gateway")).toContainText("3 outages");
  await page.getByRole("button", { name: "Show changes Public address", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Public address" });
  await expect(dialog).toContainText("198.51.100.108");
  await expect(dialog).toContainText("203.0.113.25");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Reconnect WAN", exact: true }).click();
  await page.locator("[data-mr-confirm-cancel]").click();
  expect(requestedAction).toBe("");
  await page.getByRole("button", { name: "Reconnect WAN", exact: true }).click();
  await page.locator("[data-mr-confirm-accept]").click();
  await expect.poll(() => requestedAction).toBe("wan-reconnect");
  await expect(page.getByText("Service recovery completed. Check now to verify current connectivity.")).toBeVisible();
});

test("Known devices shows activity and sends a timed Internet pause", async ({ page }) => {
  await stubDashboard(page);
  let pauseRequest: { ip?: string; seconds?: number } = {};
  await page.route("**/api/v1/devices/pauses", route => route.fulfill({ json: { pauses: pauseRequest.ip ? [{ ip: pauseRequest.ip, until_unix: CURRENT_EPOCH + 900 }] : [] } }));
  await page.route("**/api/v1/devices/pause", async (route) => {
    pauseRequest = route.request().postDataJSON() as { ip?: string; seconds?: number };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ success: true, pauses: [{ ip: "192.168.1.60", until_unix: Math.floor(Date.now() / 1000) + 900 }] }) });
  });

  await page.goto("/#network");
  const row = page.locator("#network-devices tbody tr").filter({ hasText: "Kids iPad" });
  await expect(row).not.toContainText("Online");
  await row.locator("button.hz-row-open").click();
  const dialog = page.getByRole("dialog", { name: "Kids iPad" });
  await dialog.getByRole("button", { name: "Pause for 15 min" }).click();
  await expect.poll(() => pauseRequest).toEqual({ ip: "192.168.1.60", seconds: 900 });
  await expect(dialog).toContainText("Internet paused");
  await expect(dialog.getByRole("button", { name: "Resume" })).toBeVisible();
});

for (const accountingEnabled of [false, true]) {
  test(`DHCP leases do not imply presence after a MAC change (accounting ${accountingEnabled})`, async ({ page }) => {
    await stubDashboard(page);
    const oldLease = { hostname: "test-laptop", mac: "02:00:00:00:00:14", ip_address: "192.168.1.14", expires_at: CURRENT_EPOCH + 43_200 };
    const newLease = { hostname: "", mac: "02:00:00:00:00:36", ip_address: "192.168.1.236", expires_at: 0 };
    const config = structuredClone(CONFIG) as RouterConfig;
    config.accounting = { ...CONFIG.accounting, enabled: accountingEnabled };
    config.dhcp.static_leases = [{ id: "test-reservation", hostname: oldLease.hostname, mac: oldLease.mac, ip_address: oldLease.ip_address }];
    await page.route("**/api/v1/config", (route) => route.fulfill({ json: config }));
    await page.route("**/api/v1/system", (route) => route.fulfill({ json: { ...SYSTEM, runtime: { ...SYSTEM.runtime, dhcp_leases: [oldLease, newLease] } } }));
    await networkAPI(page, () => config, [oldLease, newLease]);
    await page.goto("/#network");
    const table = page.locator("#network-devices");
    await expect(table).toContainText("A lease does not prove that a device is on.");
    const oldRow = table.locator("tbody tr").filter({ hasText: "test-laptop" });
    await expect(oldRow).toContainText("192.168.1.14");
    await expect(oldRow).toContainText("Until ");
    await expect(oldRow).not.toContainText(/Online|just now/);
    const newRow = table.locator("tbody tr").filter({ hasText: "192.168.1.236" });
    await expect(newRow).toContainText("Without an end");
    if (accountingEnabled) {
      const history = table.locator("tbody tr").filter({ hasText: "192.168.1.60" });
      await expect(history).toContainText("History");
      await expect(history).not.toContainText(/Online|Offline/);
    }
  });
}

test("LAN tables fit laptop and phone widths without horizontal scroll or clipped actions", async ({ page, isMobile }) => {
  await stubDashboard(page);
  if (!isMobile) await page.setViewportSize({ width: 1280, height: 900 });
  const config = structuredClone(CONFIG) as RouterConfig;
  config.dhcp.static_leases = Array.from({ length: 12 }, (_, i) => ({ id: `test-${i}`, hostname: `Office computer with a long name ${i}`, mac: `02:00:00:00:00:${(i + 20).toString(16)}`, ip_address: `192.168.1.${i + 20}` }));
  await page.route("**/api/v1/config", (route) => route.fulfill({ json: config }));
  await page.goto("/#network");
  const card = page.locator("#network-devices");
  await expect(card.locator("tbody tr")).toHaveCount(13);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
});

for (const name of [" office-tablet ", ""]) {
  test(`Reserve IP saves ${name ? "an edited" : "an optional empty"} device name and keeps concurrent reservations`, async ({ page }) => {
    await stubDashboard(page);
    let config = { ...structuredClone(CONFIG), dhcp: { ...CONFIG.dhcp, static_leases: [] as StaticLease[] } };
    let submitted: RouterConfig | undefined;
    await page.route("**/api/v1/config", async (route) => {
      if (route.request().method() === "PUT") {
        submitted = route.request().postDataJSON() as RouterConfig;
        config = { ...config, dhcp: submitted.dhcp };
      }
      await route.fulfill({ json: config });
    });
    await networkAPI(page, () => config);
    await page.route("**/api/v1/config/preview", (route) => route.fulfill({ json: { changes: ["Reserve device address"], risk: "low", requires_confirmation: false } }));
    await acceptConfirms(page);

    await page.goto("/#network");
    await page.locator("#network-devices tbody tr").filter({ hasText: "Kids iPad" }).locator("button.hz-row-open").click();
    await page.getByRole("button", { name: "Reserve IP for Kids iPad" }).click();
    const dialog = page.getByRole("dialog", { name: "A fixed address for Kids iPad" });
    const deviceName = dialog.getByLabel("Device name");
    await expect(deviceName).toHaveValue("Kids iPad");
    await deviceName.fill("temporary-name");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Reserve IP for Kids iPad" }).click();
    await expect(deviceName).toHaveValue("Kids iPad");
    await deviceName.fill(name);
    await dialog.getByLabel("Address", { exact: true }).fill("192.168.1.14");
    await expect(dialog.getByLabel("MAC address", { exact: true })).toHaveAttribute("readonly", "");

    const concurrent = { id: "printer", hostname: "printer", mac: "00:00:5e:00:53:14", ip_address: "192.168.1.15" };
    config.dhcp.static_leases.push(concurrent);
    await dialog.getByRole("button", { name: "Reserve IP", exact: true }).click();
    await expect.poll(() => submitted?.dhcp.static_leases).toEqual([
      concurrent,
      { id: expect.any(String), hostname: name.trim(), mac: "00:00:5e:00:53:13", ip_address: "192.168.1.14" },
    ]);
    await expect(dialog).not.toBeVisible();
    await page.keyboard.press("Escape");
    const connected = page.locator("#network-devices");
    await expect(connected.locator("tbody tr").filter({ hasText: "192.168.1.14" })).toContainText("Reserved");
    await expect(connected.locator("tbody tr").filter({ hasText: "192.168.1.14" })).toContainText(name.trim() || "Unnamed device");
  });
}

test("Device search filters cleanly on Overview and LAN & DHCP", async ({ page }) => {
  await stubDashboard(page);
  await page.goto("/#network");
  const search = page.getByRole("searchbox", { name: "Search devices" });
  await expect(search).toHaveCount(1);
  await search.fill("no-match"); await expect(page.locator("#network-devices tbody tr")).toHaveCount(0);
  await search.fill("Kids"); await expect(page.locator("#network-devices tbody tr")).toHaveCount(1);
});

for (const theme of ["light", "dark"]) {
  test(`Overview boot activity stays visible without overflow in ${theme} mode`, async ({ page, isMobile }) => {
    await stubDashboard(page);
    await page.addInitScript((theme) => localStorage.setItem("minimalrouter:theme", theme), theme);
    if (!isMobile) await page.setViewportSize({ width: 1600, height: 1100 });
    await page.goto("/");
    const boot = page.locator("#boot-activity");
    await expect(boot.getByText("System", { exact: true })).toBeVisible();
    await expect(boot.locator(".hz-boot > li")).toHaveCount(6);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  });
}
