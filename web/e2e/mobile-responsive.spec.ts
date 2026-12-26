import { networkFixture } from "./fixtures/network";
import { expect, test, type Page, type Route } from "@playwright/test";

const CONFIG = {
  revision: 42,
  updated_at: new Date().toISOString(),
  system: { hostname: "minimalrouter", domain: "lan", https_enabled: true, https_port: 8443, management_access: "lan_and_wireguard" },
  wan: { interface: "eth0", enabled: true, username: "isp", mtu: 1492 },
  lan: { interface: "eth1", ip_address: "192.168.1.1", netmask: "255.255.255.0", cidr: "192.168.1.1/24" },
  dhcp: { enabled: true, dns_enabled: true, range_start: "192.168.1.100", range_end: "192.168.1.200", lease_time: "12h", dns_servers: ["1.1.1.1"], static_leases: [] },
  dns: { records: [] },
  firewall: { default_wan_input_policy: "deny", wan_ingress_mode: "wireguard_only", stateful_firewall: true, port_forwards: [], custom_rules: [] },
  wireguard: { enabled: true, interface: "wg0", listen_port: 51820, address: "10.8.0.1/24", peers: [] },
  wg_client: { enabled: false, interface: "wg1", address: "", public_key: "", endpoint: "", allowed_ips: [], persistent_keepalive: 25 },
  cloudflare: { ddns_enabled: true, ddns_provider: "noip", domain: "router.example.net", tunnel_enabled: false },
  squid_proxy: { enabled: true, port: 3128, username: "proxyadmin", restricted_ips: [] },
  adguard: { enabled: true, blocklist_url: "", last_updated: "Never", device_profiles: [] },
  qos: { enabled: true, algorithm: "cake", download_limit_mbps: 600, upload_limit_mbps: 400 },
  accounting: { enabled: false, retention_months: 13 },
  wifi: { enabled: false, interface: "wlan0", ssid: "MinimalRouter-Home", band: "5ghz", channel: 36, hide_ssid: false },
  trusted_networks: ["192.168.1.0/24"],
};

const SYSTEM = {
  status: "Connected",
  version: "v0.6.0-beta",
  revision: 42,
  update_trust_configured: true,
  recovery_required: false,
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
  },
};

const STARTUP = {
  boots: [{
    id: "boot-1",
    started_at: new Date(Date.now() - 60_000).toISOString(),
    completed: true,
    readiness: {
      management_seconds: 1,
      pppoe_seconds: 4,
      dns_seconds: 5,
      internet_seconds: 6,
      wireguard_seconds: 7,
    },
    events: [{ offset_seconds: 3, kind: "routerd", message: "configuration reconciled" }],
    samples: [{ offset_seconds: 7, cpu_percent: 4.2, memory_used_mb: 178, memory_total_mb: 512 }],
  }],
};

const SECTIONS = [
  ["overview", "Overview"],
  ["gateway", "Gateway Quality"],
  ["network", "LAN & DHCP"],
  ["firewall", "Firewall"],
  ["security", "Security"],
  ["dns-filter", "DNS Filter"],
  ["qos", "QoS / SQM"],
  ["wireguard", "WireGuard"],
  ["cloudflare", "DynDNS"],
  ["wifi", "Wi-Fi AP"],
  ["traffic", "Traffic"],
  ["dns-activity", "DNS Activity"],
  ["squid", "Squid Proxy"],
  ["recovery", "Recovery"],
  ["logs", "Logs"],
  ["about", "About"],
] as const;

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function stubApi(page: Page) {
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/session") return json(route, { authenticated: true, csrf_token: "test", totp_enabled: false });
    if (path === "/api/v1/setup/status") return json(route, { first_run: false });
    if (path === "/api/v1/config") return json(route, CONFIG);
    if (path === "/api/v1/system") return json(route, SYSTEM);
    if (path === "/api/v1/health") return json(route, {
      state: "healthy",
      headline: "All systems normal",
      checks: [
        { id: "dns_dhcp", label: "DNS and DHCP", state: "healthy", summary: "dnsmasq is serving" },
        { id: "storage", label: "Storage", state: "healthy", summary: "25% used" },
      ],
      generated_at: new Date().toISOString(),
    });
    if (path === "/api/v1/gateway/summary") return json(route, {
      available: true,
      enabled: true,
      state: "healthy",
      link: { connected: true, interface: "ppp0" },
      packet_loss_percent: 0,
      pppoe_uptime_seconds: 3600,
      reconnects_1h: 0,
      reconnects_24h: 0,
    });
    if (path === "/api/v1/gateway/settings") return json(route, { enabled: true, targets: ["1.1.1.1", "8.8.8.8"], interval_seconds: 30 });
    if (path === "/api/v1/gateway/history") return json(route, { window: "1h", points: [] });
    if (path === "/api/v1/startup/boots") return json(route, STARTUP);
    if (path === "/api/v1/startup/boots/boot-1") return json(route, { boot: STARTUP.boots[0], status: "ready" });
    if (path === "/api/v1/snapshots") return json(route, { snapshots: [] });
    if (path === "/api/v1/transactions/pending") return json(route, {});
    if (path === "/api/v1/audit/events") return json(route, { events: [], matching_count: 0 });
    if (path === "/api/v1/accounting") return json(route, { available: true, enabled: false, months: [], updated_at: new Date().toISOString() });
    if (path === "/api/v1/wireguard/provisioning-preview") return json(route, { client_ip: "10.8.0.2/32", server_endpoint: "router.example.net:51820" });
    return json(route, {});
  });
}

async function expectNoPageOverflow(page: Page) {
  const geometry = await page.evaluate(() => {
    const main = document.querySelector<HTMLElement>(".hz-main")!.getBoundingClientRect();
    return {
      viewport: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      mainLeft: main.left,
      mainRight: main.right,
    };
  });
  expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewport + 1);
  expect(geometry.bodyWidth).toBeLessThanOrEqual(geometry.viewport + 1);
  expect(geometry.mainLeft).toBeGreaterThanOrEqual(-1);
  expect(geometry.mainRight).toBeLessThanOrEqual(geometry.viewport + 1);
}

for (const width of [390, 768, 1024, 1440]) {
  test.describe(`card layout at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test.beforeEach(async ({ page }) => { await stubApi(page); });

    test("traffic switch and scene stay inside the viewport", async ({ page }) => {
      await page.goto("/#traffic");
      const toggle = page.getByRole("switch", { name: "Count traffic per device" });
      await expect(toggle).toBeVisible();
      const box = (await toggle.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
      await expectNoPageOverflow(page);
    });

    test("network settings cards stay inside their grid without clipping", async ({ page }) => {
      await page.goto("/#network");
      const settings = page.locator("#network .hz-setting");
      await expect(settings).toHaveCount(6);
      for (const card of await settings.all()) {
        const bounds = (await card.boundingBox())!;
        expect(bounds.x).toBeGreaterThanOrEqual(0);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
      }
      await expectNoPageOverflow(page);
    });

    test("DNS device schedule card fits cleanly at every width", async ({ page }) => {
      await page.route("**/api/v1/config", route => json(route, {
        ...CONFIG,
        adguard: { ...CONFIG.adguard, device_profiles: [{
          id: "kids", name: "Kids tablet", enabled: true,
          ip_addresses: ["192.168.1.50"], services: ["youtube", "steam"],
          schedule: { weekday_windows: [{ start: "18:00", end: "21:30" }], weekend_mode: "all_day" },
        }] },
      }));
      await page.goto("/#dns-filter");
      const profile = page.getByRole("listitem", { name: "Kids tablet", exact: true });
      await expect(profile).toBeVisible();
      const bounds = (await profile.boundingBox())!;
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width + 1);
      await expectNoPageOverflow(page);
    });

    test("connected device names remain readable in the device table", async ({ page }) => {
      await page.route("**/api/v1/network/devices", route => json(route, networkFixture("/api/v1/network/devices", CONFIG, [{
        hostname: "workstation", ip_address: "192.168.1.50", mac: "00:00:5e:00:53:10", expires_at: Math.floor(Date.now() / 1000) + 3600,
      }])));
      await page.goto("/#network");
      const name = page.locator("#network-devices").getByRole("button", { name: "workstation" });
      await expect(name).toBeVisible();
      const box = (await name.boundingBox())!;
      expect(box.width).toBeGreaterThan(60);
      await expectNoPageOverflow(page);
    });
  });
}

test.use({ viewport: { width: 390, height: 844 } });

test("narrow topbar keeps tools aligned and supports reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stubApi(page);
  await page.goto("/#network");
  const search = page.getByRole("button", { name: "Find settings" });
  const bell = page.getByRole("button", { name: /Notifications/ });
  const [first, second] = await Promise.all([search.boundingBox(), bell.boundingBox()]);
  expect(Math.abs(first!.y - second!.y)).toBeLessThanOrEqual(2);
  expect(first!.x + first!.width).toBeLessThanOrEqual(second!.x + 1);
  expect(second!.x + second!.width).toBeLessThanOrEqual(320);
  await expectNoPageOverflow(page);
});

test("bottom tab bar stays fixed within the phone viewport", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile-only responsive regression");
  await stubApi(page);
  await page.goto("/");
  const tabs = page.getByRole("navigation", { name: "Router places" });
  await expect(tabs).toBeVisible();
  await expect(tabs.locator("a")).toHaveCount(6);
  const box = (await tabs.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(391);
});

test("every dashboard section stays inside the mobile viewport", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile-only responsive regression");
  test.setTimeout(90_000);
  await stubApi(page);
  await page.goto("/");
  await expect(page.locator(".hz-app")).toBeVisible();

  for (const [id] of SECTIONS) {
    await page.goto(`/#${id}`);
    await expect(page.locator(`#${id}`)).toBeVisible();
    await expect(page.locator("#dashboard-title")).toBeVisible();
    await expectNoPageOverflow(page);
  }
});

test("startup timeline renders cleanly inside Logs on mobile and desktop", async ({ page }) => {
  await stubApi(page);
  await page.goto("/#logs");
  const list = page.getByRole("list", { name: "What was ready and when" });
  await expect(list).toBeVisible();
  await expect(list.locator("> li")).toHaveCount(7);
  await expectNoPageOverflow(page);
});

test.describe("desktop shell alignment", () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  test("top bar stays aligned and all 6 navigation groups fit horizontally", async ({ page, isMobile }) => {
    test.skip(isMobile, "desktop-only frame regression");
    await stubApi(page);
    await page.goto("/");
    const nav = page.getByRole("navigation", { name: "Router sections" });
    await expect(nav.locator("[data-place]")).toHaveCount(6);
    const boxes = await nav.locator("[data-place]").evaluateAll(nodes => nodes.map(n => n.getBoundingClientRect()));
    expect(new Set(boxes.map(b => Math.round(b.y))).size).toBe(1);
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].x).toBeGreaterThan(boxes[i - 1].x);
    await expectNoPageOverflow(page);
  });
});
