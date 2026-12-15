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
  version: "v0.1.5-beta",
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
] as const;

function json(route: Route, body: unknown, status = 200) {
  return route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
}

async function stubApi(page: Page) {
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/auth/session") return json(route, { authenticated: true, csrf_token: "test" });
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
    if (path === "/api/v1/snapshots") return json(route, []);
    if (path === "/api/v1/transactions/pending") return json(route, {});
    if (path === "/api/v1/audit/events") return json(route, { events: [] });
    if (path === "/api/v1/accounting") return json(route, { available: true, enabled: false, months: [], updated_at: new Date().toISOString() });
    if (path === "/api/v1/wireguard/provisioning-preview") return json(route, { client_ip: "10.8.0.2/32", server_endpoint: "router.example.net:51820" });
    return json(route, {});
  });
}

async function expectNoPageOverflow(page: Page) {
  // The shell animates `transform` on .dashboard-main for 180ms when the menu
  // closes, so measuring the moment the class drops catches the element
  // mid-flight and reports a false overflow. Poll until it has settled.
  await expect
    .poll(async () => page.evaluate(() => document.querySelector<HTMLElement>(".dashboard-main")!.getBoundingClientRect().left), { timeout: 3000 })
    .toBeGreaterThanOrEqual(-1);

  const geometry = await page.evaluate(() => {
    const main = document.querySelector<HTMLElement>(".dashboard-main")!.getBoundingClientRect();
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

// These checks measure content inside cards: a shell with overflow-x:hidden
// can pass the page-width check while clipping an overflowing control.
for (const width of [390, 768, 1024, 1440]) {
  test.describe(`card layout at ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test.beforeEach(async ({ page }) => { await stubApi(page); });

    test("accounting description and checkbox fit inside their card", async ({ page }) => {
      await page.goto("/#traffic");
      const card = page.locator(".service-inline-control");
      await expect(card).toBeVisible();
      const box = await card.boundingBox();
      const copy = await card.locator(":scope > div").boundingBox();
      const control = await card.locator(".checkbox-row").boundingBox();
      expect(box).not.toBeNull();
      expect(copy).not.toBeNull();
      expect(control).not.toBeNull();
      for (const child of [copy!, control!]) {
        expect(child.x - box!.x).toBeGreaterThanOrEqual(12);
        expect(box!.x + box!.width - child.x - child.width).toBeGreaterThanOrEqual(12);
      }
      expect(copy!.width).toBeGreaterThan(180);
      // They may sit alongside each other or stack, but never overlap.
      expect(control!.x >= copy!.x + copy!.width || control!.y >= copy!.y + copy!.height).toBe(true);
      const checkbox = await card.getByRole("checkbox").boundingBox();
      expect(checkbox!.height).toBeLessThanOrEqual(24);
      expect(control!.height).toBeGreaterThanOrEqual(44);
      await expectNoPageOverflow(page);
    });

    test("independent network forms retain one inset and no accumulated heading margins", async ({ page }) => {
      await page.goto("/#network");
      const forms = page.locator("#network .net-config-grid .net-editor");
      await expect(forms).toHaveCount(4);
      for (const form of await forms.all()) {
        const bounds = (await form.boundingBox())!;
        const body = (await form.locator(".net-card-body").boundingBox())!;
        expect(body.x).toBeGreaterThanOrEqual(bounds.x);
        expect(body.x + body.width).toBeLessThanOrEqual(bounds.x + bounds.width);
        for (const input of await form.locator("input").all()) {
          const field = (await input.boundingBox())!;
          expect(field.x - bounds.x).toBeGreaterThanOrEqual(12);
          expect(field.x + field.width).toBeLessThanOrEqual(bounds.x + bounds.width - 12);
        }
      }
      await expectNoPageOverflow(page);
    });

    test("multiline DNS schedules keep space above and below their text", async ({ page }) => {
      await page.route("**/api/v1/config", route => json(route, {
        ...CONFIG,
        adguard: { ...CONFIG.adguard, device_profiles: [{
          id: "kids", name: "Kids tablet", enabled: true,
          ip_addresses: ["192.168.1.50"], services: ["youtube", "steam"],
          schedule: { weekday_windows: [{ start: "18:00", end: "21:30" }], weekend_mode: "all_day" },
        }] },
      }));
      await page.goto("/#dns-filter");
      const profile = page.getByRole("region", { name: "Kids tablet", exact: true });
      await expect(profile).toBeVisible();
      await profile.getByText("View exact weekly times", { exact: true }).click();
      const schedule = profile.locator(".dns-device-schedule");
      await expect(schedule.locator(".dns-device-full-week p")).toContainText("18:00–21:30");
      const inset = await schedule.evaluate(cell => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        const text = range.getBoundingClientRect();
        const bounds = cell.getBoundingClientRect();
        return { top: text.top - bounds.top, bottom: bounds.bottom - text.bottom };
      });
      expect(inset.top).toBeGreaterThanOrEqual(10);
      expect(inset.bottom).toBeGreaterThanOrEqual(10);
      await expectNoPageOverflow(page);
    });

    test("connected device names remain readable beside fixed-width columns", async ({ page }) => {
      await page.route("**/api/v1/network/devices", route => json(route, networkFixture("/api/v1/network/devices", CONFIG, [{
        hostname: "workstation", ip_address: "192.168.1.50", mac: "00:00:5e:00:53:10", expires_at: Math.floor(Date.now() / 1000) + 3600,
      }])));
      await page.goto("/#network");
      const name = page.locator(".net-device-identity").filter({ hasText: "workstation" });
      await expect(name).toBeVisible();
      const box = await name.boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(180);
      await expectNoPageOverflow(page);
    });
  });
}

test.use({ viewport: { width: 390, height: 844 } });

test("narrow navigation aligns notifications with search and supports reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await stubApi(page);
  await page.goto("/#network");
  await page.getByRole("button", { name: "Open navigation" }).click();
  const search = page.getByRole("button", { name: "Find settings" });
  const bell = page.getByRole("button", { name: /Notifications:/ });
  await expect(search).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(bell).toBeFocused();
  const [first, second] = await Promise.all([search.boundingBox(), bell.boundingBox()]);
  expect(first!.y).toBeCloseTo(second!.y, 0);
  expect(first!.height).toBe(second!.height);
  expect(first!.x + first!.width).toBeLessThan(second!.x);
  expect(second!.x + second!.width).toBeLessThanOrEqual(320);
});

test("mobile navigation keeps focus out of the hidden page and restores it on dismissal", async ({ page }) => {
  await stubApi(page);
  await page.goto("/");
  const toggle = page.locator(".mobile-navigation-toggle");
  const main = page.locator(".dashboard-main");
  await toggle.click();
  await expect(main).toHaveAttribute("inert", "");
  await expect(page.getByRole("button", { name: "Find settings" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await expect(main).not.toHaveAttribute("inert");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await page.mouse.click(15, 310);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(toggle).toBeFocused();
  await toggle.click();
  await page.setViewportSize({ width: 665, height: 844 });
  await expect(main).toHaveAttribute("inert", "");
  await page.setViewportSize({ width: 1024, height: 844 });
  await expect(main).not.toHaveAttribute("inert");
  await expect(page.locator("body")).not.toHaveCSS("position", "fixed");
});

test("mobile menu pushes the page away and keeps the control fixed top-right", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile-only responsive regression");
  await stubApi(page);
  await page.goto("/");
  await expect(page.locator(".dashboard-app")).toBeVisible();

  const menu = page.locator(".mobile-navigation-toggle");
  const sidebar = page.locator(".dashboard-sidebar");
  const main = page.locator(".dashboard-main");
  await expect(menu).toBeVisible();

  const initialButton = await menu.boundingBox();
  expect(initialButton).not.toBeNull();
  // Wait for the page to stop growing before taking the scroll baseline. The
  // dashboard fills in asynchronously, so scrolling too early is clamped to a
  // shorter document and the baseline no longer matches what the shell locks.
  await expect
    .poll(async () => page.evaluate(() => document.documentElement.scrollHeight), { timeout: 10_000, intervals: [200, 200, 300, 500] })
    .toBeGreaterThan(1200);
  let stable = -1;
  await expect
    .poll(async () => {
      const height = await page.evaluate(() => document.documentElement.scrollHeight);
      const settled = height === stable;
      stable = height;
      return settled;
    }, { timeout: 10_000 })
    .toBe(true);

  await page.evaluate(() => window.scrollTo(0, Math.min(420, Math.max(0, document.documentElement.scrollHeight - innerHeight))));
  // WebKit clamps the requested offset to the document height it has at that
  // instant and settles on the real target a few frames later, so read the
  // baseline only once the offset itself has stopped moving.
  let lastOffset = -1;
  await expect
    .poll(async () => {
      const offset = await page.evaluate(() => window.scrollY);
      const settled = offset === lastOffset;
      lastOffset = offset;
      return settled;
    }, { timeout: 10_000 })
    .toBe(true);
  const savedScroll = await page.evaluate(() => window.scrollY);
  const scrolledButton = await menu.boundingBox();
  expect(scrolledButton).not.toBeNull();
  expect(Math.abs((scrolledButton?.x ?? 0) - (initialButton?.x ?? 0))).toBeLessThanOrEqual(1);
  expect(Math.abs((scrolledButton?.y ?? 0) - (initialButton?.y ?? 0))).toBeLessThanOrEqual(1);

  await menu.click();
  await expect(sidebar).toHaveClass(/is-open/);
  await page.waitForTimeout(680);

  const sidebarBox = await sidebar.boundingBox();
  expect(sidebarBox).not.toBeNull();
  expect(Math.abs(sidebarBox?.x ?? 0)).toBeLessThanOrEqual(1);
  expect(Math.abs(sidebarBox?.y ?? 0)).toBeLessThanOrEqual(1);
  expect(sidebarBox?.width ?? 0).toBeGreaterThanOrEqual(389);
  expect(sidebarBox?.height ?? 0).toBeGreaterThanOrEqual(843);

  const pushed = await main.evaluate((element) => ({
    transform: getComputedStyle(element).transform,
    left: element.getBoundingClientRect().left,
    right: element.getBoundingClientRect().right,
  }));
  expect(pushed.transform).not.toBe("none");
  expect(pushed.left).toBeLessThan(-70);
  expect(pushed.right).toBeLessThan(390);
  expect(await page.evaluate(() => getComputedStyle(document.body).position)).toBe("fixed");
  expect(await menu.evaluate((element) => getComputedStyle(element, "::before").content)).toContain("×");

  await menu.click();
  await expect(sidebar).not.toHaveClass(/is-open/);
  // Unlocking restores the scroll offset in one call, but the document only
  // regains its full height as the close transition runs, so the browser clamps
  // the position for a few frames before it lands. Poll instead of sampling
  // once at 40ms.
  await expect
    .poll(async () => Math.abs((await page.evaluate(() => window.scrollY)) - savedScroll), { timeout: 3000 })
    .toBeLessThanOrEqual(2);

  await menu.click();
  await expect(sidebar).toHaveClass(/is-open/);
  await page.keyboard.press("Escape");
  await expect(sidebar).not.toHaveClass(/is-open/);

  // No scrim-close assertion here. The drawer is deliberately full-bleed on a
  // phone: measured at 412px it spans the whole viewport while .dashboard-main
  // is pushed to -183..176, entirely behind it, so no point of the page is
  // reachable to tap "outside". The affordances that do exist — the × control
  // and Escape — are both covered above.
  await menu.click();
  await expect(sidebar).toHaveClass(/is-open/);
  await menu.click();
  await expect(sidebar).not.toHaveClass(/is-open/);
});

test("the menu control sits in the topbar row with the other controls", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile-only responsive regression");
  await stubApi(page);
  await page.goto("/");
  await expect(page.locator(".mobile-navigation-toggle")).toBeVisible();

  // It was a 46px square hanging below 42-48px circles and past the gutter.
  const geometry = await page.evaluate(() => {
    const box = (el: Element) => el.getBoundingClientRect();
    const controls = [...document.querySelectorAll(".classic-topbar-actions :is(.classic-topbar-button, .classic-help-button, .classic-account-button)")]
      .filter((el) => (el as HTMLElement).offsetWidth > 0)
      .map(box);
    const menu = box(document.querySelector(".mobile-navigation-toggle")!);
    const page = box(document.querySelector("#overview")!);
    return { controls: controls.map((r) => ({ w: r.width, h: r.height, cy: r.top + r.height / 2 })), menu: { w: menu.width, h: menu.height, cy: menu.top + menu.height / 2, right: menu.right }, pageRight: page.right };
  });

  expect(geometry.controls.length).toBeGreaterThanOrEqual(3);
  for (const control of geometry.controls) {
    expect(Math.abs(control.h - geometry.menu.h)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(control.w - geometry.menu.w)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(control.cy - geometry.menu.cy)).toBeLessThanOrEqual(0.5);
  }
  expect(Math.abs(geometry.menu.right - geometry.pageRight)).toBeLessThanOrEqual(1);
});

test("every dashboard section stays inside the mobile viewport", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile-only responsive regression");
  // Fourteen sections, each opening and closing the drawer. The close animation
  // is a deliberate 620ms cubic-bezier with a long tail, and WebKit needs about
  // 1.5s before the transform is fully released, so the default 30s budget is
  // not enough for the walk.
  test.setTimeout(120_000);
  await stubApi(page);
  await page.goto("/");
  await expect(page.locator(".dashboard-app")).toBeVisible();

  for (const [id, label] of SECTIONS) {
    if (id !== "overview") {
      await page.locator(".mobile-navigation-toggle").click();
      await expect(page.locator(".dashboard-sidebar")).toHaveClass(/is-open/);
      await page.locator(`.dashboard-navigation a[href="#${id}"]`).click();
      await expect(page.locator(".dashboard-sidebar")).not.toHaveClass(/is-open/);
    }
    await expect(page.locator(".classic-page-heading h1")).toHaveText(label);
    await expectNoPageOverflow(page);
  }
});

test("startup timeline stacks vertically inside Logs on mobile", async ({ page, isMobile }) => {
  test.skip(!isMobile, "mobile-only responsive regression");
  await stubApi(page);
  await page.goto("/#logs");
  await expect(page.locator(".startup-timeline")).toBeVisible();

  const timeline = page.locator(".startup-timeline .tl");
  const items = timeline.locator(".tl-item");
  await expect(items).toHaveCount(7);
  const layout = await timeline.evaluate((element) => ({
    flow: getComputedStyle(element).gridAutoFlow,
    overflowX: getComputedStyle(element).overflowX,
  }));
  // Seven 122px cards in a sideways strip were too cramped on a phone; the
  // steps now read top to bottom with full-width descriptions.
  expect(layout.flow).toContain("row");
  expect(layout.overflowX).toBe("visible");

  const first = await items.nth(0).boundingBox();
  const second = await items.nth(1).boundingBox();
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();
  expect((second?.y ?? 0) - (first?.y ?? 0)).toBeGreaterThan(20);
  expect(Math.abs((second?.x ?? 0) - (first?.x ?? 0))).toBeLessThanOrEqual(2);
  const bodyWidth = await timeline.locator(".tl-body").first().evaluate((element) => element.getBoundingClientRect().width);
  expect(bodyWidth).toBeGreaterThan(180);
  await expectNoPageOverflow(page);
});

test.describe("desktop final frame", () => {
  test.use({ viewport: { width: 1600, height: 900 } });

  // The frame this asserted was the v0.1.5 one: the rail floated 37px in from
  // the viewport edge, so the page had three gutters of the same size. Studio
  // runs the rail flush to the edge as a full-height panel, which leaves two -
  // rail to content, and content to the right edge. Those two still have to be
  // equal, and the topbar still has to align with the content under it; that is
  // what this test is for. The outer inset is gone, not merely a different
  // number, so asserting it would be asserting the retired design.
  test("runs the rail flush and keeps one gutter either side of the page", async ({ page, isMobile }) => {
    test.skip(isMobile, "desktop-only frame regression");
    await stubApi(page);
    await page.goto("/");
    await expect(page.locator(".classic-dashboard-overview")).toBeVisible();

    const geometry = await page.evaluate(() => {
      const sidebar = document.querySelector<HTMLElement>(".dashboard-sidebar")!.getBoundingClientRect();
      const overview = document.querySelector<HTMLElement>(".classic-dashboard-overview")!.getBoundingClientRect();
      const topbar = document.querySelector<HTMLElement>(".dashboard-topbar")!.getBoundingClientRect();
      return {
        viewport: window.innerWidth,
        sidebarLeft: sidebar.left,
        sidebarRight: sidebar.right,
        overviewLeft: overview.left,
        overviewRight: overview.right,
        topbarLeft: topbar.left,
        topbarRight: topbar.right,
      };
    });

    const railToPage = geometry.overviewLeft - geometry.sidebarRight;
    const pageToEdge = geometry.viewport - geometry.overviewRight;

    expect(geometry.sidebarLeft).toBeLessThanOrEqual(1);
    expect(Math.abs(railToPage - 38)).toBeLessThanOrEqual(1);
    expect(Math.abs(pageToEdge - railToPage)).toBeLessThanOrEqual(1);
    expect(Math.abs(geometry.topbarLeft - geometry.overviewLeft)).toBeLessThanOrEqual(1);
    expect(Math.abs(geometry.topbarRight - geometry.overviewRight)).toBeLessThanOrEqual(1);
    // The topbar health pill was removed: the Needs attention card on Overview
    // already carries that state, and the pill duplicated it in a narrower bar.
    await expect(page.locator(".classic-setup-pill")).toHaveCount(0);
    await expect(page.locator(".overview-service-ribbon .overview-service-chip").filter({ hasText: /^Gateway / })).toBeHidden();
  });

  test("startup timeline stays a single horizontal sequence on desktop", async ({ page, isMobile }) => {
    test.skip(isMobile, "desktop-only timeline regression");
    await stubApi(page);
    await page.goto("/#logs");
    await expect(page.locator(".startup-timeline")).toBeVisible();

    const items = page.locator(".startup-timeline .tl-item");
    await expect(items).toHaveCount(7);
    const boxes = await items.evaluateAll((nodes) => nodes.map((node) => {
      const rect = (node as HTMLElement).getBoundingClientRect();
      return { x: rect.x, y: rect.y };
    }));
    expect(new Set(boxes.map((box) => Math.round(box.y))).size).toBe(1);
    for (let i = 1; i < boxes.length; i += 1) expect(boxes[i].x).toBeGreaterThan(boxes[i - 1].x);
  });
});
