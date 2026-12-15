import { networkFixture } from "./fixtures/network";
import manifest from "../package.json" with { type: "json" };
import type { RouterConfig } from "../src/api-types";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";

/*
 * The visual contract for the dashboard's single Studio look.
 *
 * This exists because the stylesheet consolidation deletes layers that other
 * layers were quietly depending on. Every section is captured here first, so a
 * rule that turns out to have been load-bearing shows up as a pixel diff
 * instead of as something an operator notices months later.
 *
 * Run it with `pnpm --dir web test:visual`, never with playwright directly:
 * the preview server serves dist/, so without a build first this compares the
 * previous build against itself and passes while proving nothing.
 *
 * Baselines are committed. Regenerate deliberately, never to make a red run
 * green:  pnpm --dir web test:visual -- --update-snapshots
 *
 * Only win32 baselines exist today, so the image comparison runs on Windows
 * and is skipped elsewhere - CI included. See BASELINE_PLATFORM_SUPPORTED
 * below for what CI does still check, and for how to widen it.
 *
 * The whole API is stubbed with documentation-range values (RFC 5737 addresses,
 * RFC 7042 MACs, RFC 2606 names), so a capture never depends on an appliance or
 * on the time of day.
 */

// An absolute budget, not a ratio. A ratio of 0.002 sounds strict but allows
// ~5,000 pixels on a 1440x1800 capture - enough to hide an entire toolbar
// button, which is exactly what it did the first time this ran. This tolerates
// font antialiasing and nothing structural.
const MAX_DIFF_PIXELS = 200;

const NOW = new Date("2026-03-14T09:41:00Z");
const BOOT = { id: "visual-boot", started_at: "2026-03-14T09:40:00Z", completed: true, status: "ready", finished_seconds: 7,
  readiness: { management_seconds: 1, pppoe_seconds: 3, dns_seconds: 4, internet_seconds: 6, wireguard_seconds: 7 }, events: [],
  samples: [0, 2, 4, 7].map((offset, index) => ({ offset_seconds: offset, cpu_percent: [4, 37, 18, 5][index], memory_used_mb: 178, memory_total_mb: 1024 })) };

const CONFIG = {
  revision: 42,
  updated_at: NOW.toISOString(),
  system: { hostname: "minimalrouter", domain: "lan", timezone: "UTC", https_port: 8443, management_access: "lan_only" },
  wan: { enabled: true, mode: "pppoe", interface: "eth0", username: "subscriber@example.net", password: "[REDACTED]", mtu: 1492 },
  lan: { interface: "eth1", ip_address: "192.168.1.1", cidr: "192.168.1.1/24" },
  dhcp: {
    enabled: true, range_start: "192.168.1.100", range_end: "192.168.1.200", lease_time: "12h",
    dns_servers: ["1.1.1.1", "9.9.9.9"],
    static_leases: [
      { id: "l1", hostname: "workstation", mac: "00:00:5e:00:53:10", ip_address: "192.168.1.40" },
      { id: "l2", hostname: "printer", mac: "00:00:5e:00:53:11", ip_address: "192.168.1.41" },
    ],
  },
  firewall: {
    default_policy: "drop", allow_ping: true,
    port_forwards: [
      { id: "pf1", name: "web", protocol: "tcp", external_port: 443, internal_ip: "192.168.1.40", internal_port: 8443, enabled: true },
    ],
    custom_rules: [],
  },
  wireguard: { enabled: true, interface: "wg0", address: "10.7.0.1/24", listen_port: 51820, private_key: "[REDACTED]", peers: [] },
  wg_client: { enabled: false, interface: "wg1", private_key: "[REDACTED]", preshared_key: "[REDACTED]" },
  qos: { enabled: true, algorithm: "cake", download_limit_mbps: 540, upload_limit_mbps: 360 } satisfies RouterConfig["qos"],
  adguard: { enabled: true, filter_devices: [] },
  cloudflare: { ddns_enabled: false, domain: "", api_token: "[REDACTED]", tunnel_enabled: false, tunnel_token: "[REDACTED]" } satisfies RouterConfig["cloudflare"],
  squid_proxy: { enabled: false, port: 3128, username: "proxy", password: "[REDACTED]", restricted_ips: [] } satisfies RouterConfig["squid_proxy"],
  wifi: { enabled: false, passphrase: "[REDACTED]" },
  accounting: { enabled: true, retention_months: 13 },
  trusted_networks: ["192.168.1.0/24"],
};

const SYSTEM = {
  version: manifest.version,
  runtime: {
    uptime_seconds: 691_200, memory_total_bytes: 1_073_741_824, memory_used_bytes: 186_646_528,
    disk_total_bytes: 8_589_934_592, disk_used_bytes: 2_576_980_377,
    rx_bytes: 91_000_000_000, tx_bytes: 12_000_000_000,
    available: true, public_ip: "203.0.113.9", wan_connected: true, dhcp_leases: [],
    load_average: [0.14, 0.11, 0.09], cpu_idle_percent: 93,
  },
};

const HEALTH = { checks: [], overall: "healthy" };
const GATEWAY = {
  available: true, enabled: true, state: "healthy", timestamp: NOW.toISOString(),
  link: { connected: true, local_ip: "203.0.113.9", peer_ip: "203.0.113.1" },
  latency_ms: 18, jitter_ms: 2, packet_loss_percent: 0, pppoe_uptime_seconds: 691_200,
  reconnects_1h: 0, reconnects_24h: 0, targets: [],
};

async function stub(page: Page) {
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

  // Playwright matches the most recently registered handler first, so the
  // catch-all goes first and every specific stub below overrides it. Reversed,
  // it would swallow /api/v1/config and the dashboard would never render.
  await page.route("**/api/v1/**", (r) => json(r, {}));
  await page.route("**/api/v1/network/**", r => {
    const body = networkFixture(new URL(r.request().url()).pathname, CONFIG as unknown as RouterConfig);
    if (body?.lease_status) body.lease_status.collected_at = NOW.toISOString();
    if (body && "activity" in body) {
      return json(r, { ...body, updated_at: NOW.toISOString(), activity: {
        available: true, enabled: true, devices: [
          { address: CONFIG.dhcp.static_leases[0].ip_address, last_seen_epoch: NOW.getTime() / 1000 - 90,
            month_bytes: 5_368_709_120, new_this_month: true },
        ],
      } });
    }
    return json(r, body ?? {});
  });
  await page.route("**/api/v1/devices/pauses", r => json(r, { pauses: [] }));
  await page.route("**/api/v1/auth/session", (r) => json(r, { authenticated: true, csrf_token: "visual", read_only: false }));
  await page.route("**/api/v1/setup/status", (r) => json(r, { is_configured: true }));
  await page.route("**/api/v1/config", (r) => json(r, CONFIG));
  await page.route("**/api/v1/system", (r) => json(r, SYSTEM));
  await page.route("**/api/v1/system?view=bandwidth", (r) => json(r, SYSTEM));
  await page.route("**/api/v1/health", (r) => json(r, HEALTH));
  await page.route("**/api/v1/firewall/status", (r) => json(r, {
    revision: 42, runtime: { available: true, observed_at: NOW.toISOString(), default_deny: true,
      policies: { input: "drop", forward: "drop", output: "drop" }, loaded_revision: 42,
      revision_matches: true, configuration_match: "unverified" },
    rules: [], warnings: [], engine: { apply_in_progress: false }, pending_transaction: null,
  }));
  await page.route("**/api/v1/firewall/activity", (r) => json(r, {
    available: true, collected_at: NOW.toISOString(), allowed: 1000, blocked: 23,
    points: [{ start: NOW.toISOString(), allowed: 1000, blocked: 23, samples: 1 }],
  }));
  await page.route("**/api/v1/gateway/summary", (r) => json(r, GATEWAY));
  await page.route("**/api/v1/gateway/history", (r) => json(r, { available: true, points: [] }));
  await page.route("**/api/v1/gateway/settings", (r) => json(r, { enabled: true, interval_seconds: 30, targets: ["1.1.1.1"] }));
  // The full shape matters: the panel reads uptime_percent unconditionally once
  // available is true, and a partial stub takes the whole dashboard down.
  await page.route("**/api/v1/gateway/insights", (r) => json(r, {
    available: true, sampled_hours: 0, uptime_percent: 100, outages: 0,
    longest_outage_minutes: 0, public_ips: [],
  }));
  await page.route("**/api/v1/snapshots", (r) => json(r, { snapshots: [] }));
  await page.route("**/api/v1/recovery/status", (r) => json(r, { generated_at: NOW.toISOString(), revision: 42, last_backup_export_at: "2026-03-13T09:41:00Z", snapshot_count: 0, retention: { manual: 20, automatic: 20 }, pending: null, operation: null }));
  await page.route("**/api/v1/dns-filter", (r) => json(r, { policy: { revision: 7, categories: { threats: true, ads: true }, exceptions: [] }, domains: 12000, healthy: true, applied_at: Math.floor(NOW.getTime() / 1000), updating: false, lists: [], next_refresh_at: 0, router_time: NOW.toISOString(), timezone: "UTC", config_revision: 42, profiles: [], devices: [], blockers: [] }));
  await page.route("**/api/v1/dns-filter/operations", (r) => json(r, { operations: [], retention: 20 }));
  await page.route("**/api/v1/startup/boots", (r) => json(r, { boots: [{ ...BOOT, samples: undefined, sample_count: BOOT.samples.length, last_sample: BOOT.samples.at(-1) }] }));
  await page.route("**/api/v1/startup/boots/visual-boot", (r) => json(r, { boot: BOOT, status: BOOT.status }));
  await page.route("**/api/v1/audit/events**", (r) => json(r, { events: [], matching_count: 0, retained_count: 0, retention_limit: 5000, has_more: false, generated_at: NOW.toISOString() }));
  await page.route("**/api/v1/transactions/pending", (r) => json(r, { pending: false }));
  await page.route("**/api/v1/accounting**", (r) => json(r, { available: true, enabled: true, months: [] }));
  await page.route("**/api/v1/firmware/**", (r) => json(r, {
    enabled: true, current_version: "0.1.7", running_version: "0.1.7", channel: "beta",
    update_available: false, can_install: false, blocked_reason: "already_current",
    last_successful_check_at: NOW.toISOString(), stale: false,
  }));
}

const SECTIONS = [
  "overview", "gateway", "network", "firewall", "security", "dns-filter",
  "qos", "wireguard", "cloudflare", "wifi", "traffic", "dns-activity", "squid", "recovery", "logs",
] as const;

// A tall viewport with fullPage disabled: the sidebar and top bar are fixed, and
// a fullPage capture re-renders them at their scroll offset.
test.use({ viewport: { width: 1440, height: 1800 } });

test.skip(
  ({ browserName, isMobile }) => browserName !== "chromium" || isMobile,
  "the visual contract is captured on desktop chromium only",
);

// Text rendering differs enough between operating systems that a baseline is
// only ever valid on the platform that produced it - Playwright says so by
// putting the platform in the file name. Only win32 baselines are committed,
// so on CI's Linux runners every capture would fail for a reason that has
// nothing to do with the dashboard.
//
// So the comparison runs where a baseline exists, and the assertions that do
// not depend on rendering - that no section throws, and that nothing pushes a
// phone page sideways - run everywhere. That keeps CI honest about what it
// checked instead of green about what it skipped.
//
// To make CI check the look too, generate Linux baselines in the Playwright
// container CI uses and commit them next to these; the guard picks them up on
// its own.
const BASELINE_PLATFORM_SUPPORTED = existsSync(
  join(
    fileURLToPath(new URL(".", import.meta.url)),
    "theme-visual.spec.ts-snapshots",
    `overview-chromium-${process.platform}.png`,
  ),
);

type CaptureOptions = {
  mask?: Locator[];
  maxDiffPixels?: number;
  animations?: "disabled" | "allow";
  fullPage?: boolean;
};

async function captureLook(page: Page, name: string, options: CaptureOptions) {
  // A missing stylesheet is a rendering failure, never an acceptable new baseline.
  await expect(page.locator("body")).toHaveCSS("box-sizing", "border-box");
  await expect(page.locator("main dl > div > :not(dt, dd, script, template)")).toHaveCount(0);
  // A missing local font changes wrapping on every page, especially on phones.
  const fontLoaded = await page.evaluate(async () => {
    const faces = await document.fonts.load('400 14px "Inter Variable"', "Minimal Router");
    return faces.length > 0 && faces.every(face => face.status === "loaded");
  });
  expect(fontLoaded).toBe(true);
  if (!BASELINE_PLATFORM_SUPPORTED) {
    test.info().annotations.push({
      type: "capture-skipped",
      description: `no committed baseline for ${process.platform}; the look is not compared on this platform`,
    });
    return;
  }
  await expect(page).toHaveScreenshot(name, options);
}

// Date.now() is pinned, but timers keep running: the dashboard polls, and a
// stopped clock would leave it waiting for samples that never arrive.
async function freezeClock(page: Page) {
  await page.clock.setFixedTime(NOW);
}

async function openDashboard(page: Page, gateway = false) {
  await freezeClock(page);
  // Until Studio becomes the only look, the baseline has to ask for it
  // explicitly. Afterwards this is a harmless no-op, which is what makes the
  // before/after images comparable.
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem("minimalrouter:skin", "studio");
    } catch {
      /* private-mode browsers still render the default look */
    }
  });
  await stub(page);
  if (gateway) {
    const target = { target: "1.1.1.1", reachable: true, packets_sent: 4, packets_received: 4, packet_loss_percent: 0, latency_ms: 18, jitter_ms: 2 };
    await page.route("**/api/v1/gateway/summary", r => r.fulfill({ json: { ...GATEWAY, targets: [target, { ...target, target: "9.9.9.9" }] } }));
    await page.route("**/api/v1/gateway/history?*", r => r.fulfill({ json: { points: Array.from({ length: 60 }, (_, i) => ({ timestamp: new Date(NOW.getTime()-(60-i)*60000).toISOString(), latency_ms: 18+i%5, packet_loss_percent: i===40?100:0, state: i===40?"offline":"healthy" })) } }));
    await page.route("**/api/v1/gateway/insights", r => r.fulfill({ json: { available: true, sampled_hours: 192, samples: 23040, uptime_percent: 99.97, outages: 2, public_ip_changes: [] } }));
    await page.route("**/api/v1/gateway/recovery", r => r.fulfill({ json: { state: "armed", reason: "Watching the PPPoE link", updated_at: NOW.toISOString() } }));
    await page.route("**/api/v1/gateway/events", r => r.fulfill({ json: { outages: [], recoveries: [], recovery_history_available: true } }));
  }
  await page.goto("/");
  // The sidebar is off-canvas on phones, so wait for the shell itself.
  await page.waitForSelector(".dashboard-main", { timeout: 15_000 });
  // The live bandwidth chart animates for a moment after the first samples.
  await page.waitForTimeout(1_500);
}

test.describe("Studio look", () => {
  // The Overview eyebrow prints the current date, so without a frozen clock
  // every capture on this page turns red the next day - a red run that says
  // nothing about the dashboard. The timezone and locale are pinned for the
  // same reason: `toLocaleDateString` would otherwise render whatever the
  // machine happened to be set to.
  test.use({ timezoneId: "UTC", locale: "en-GB" });

  for (const section of SECTIONS) {
    test(`section ${section}`, async ({ page }) => {
      const crashes: string[] = [];
      page.on("pageerror", (event) => crashes.push(event.message));
      await openDashboard(page, section === "gateway");

      const link = page.locator(`a[href="#${section}"]`).first();
      await link.waitFor({ state: "visible" });
      await link.click();
      // Assert on the element that was clicked. A document-wide query can find
      // a different link to the same section and wait forever on it.
      await expect(link).toHaveClass(/is-active/);
      await page.waitForTimeout(500);
      await page.evaluate(() => window.scrollTo(0, 0));

      await captureLook(page, `${section}.png`, {
        // The bandwidth sparkline and the clock in the top bar move on their
        // own; masking them keeps the contract about layout and colour.
        mask: [page.locator(".classic-live-sync"), page.locator("canvas")],
        maxDiffPixels: MAX_DIFF_PIXELS,
        animations: "disabled",
      });
      expect(crashes, "the dashboard threw while capturing").toEqual([]);
    });
  }

  // Every section at phone width too. The mobile stylesheets are folded into
  // component media queries next, and two captures could not tell whether a
  // page survived it.
  for (const section of SECTIONS) {
    test(`phone ${section}`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await openDashboard(page, section === "gateway");
      const menu = page.locator(".dashboard-menu:visible").first();
      await menu.click();
      const link = page.locator(`a[href="#${section}"]`).first();
      await link.waitFor({ state: "visible" });
      await link.click();
      await expect(link).toHaveClass(/is-active/);
      await page.waitForTimeout(500);
      await page.evaluate(() => window.scrollTo(0, 0));

      // A phone capture is full-page: what matters is whether the whole
      // section fits the width and stacks, not just its first screen.
      await captureLook(page, `phone-${section}.png`, {
        mask: [page.locator(".classic-live-sync"), page.locator("canvas")],
        maxDiffPixels: MAX_DIFF_PIXELS,
        animations: "disabled",
        fullPage: true,
      });

      // Nothing may push the page sideways at 390px.
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, "the page scrolls horizontally at phone width").toBeLessThanOrEqual(0);
    });
  }

  test("dark form", async ({ page }) => {
    await openDashboard(page);
    await page.getByRole("button", { name: /toggle appearance/i }).click();
    await page.waitForTimeout(400);
    await captureLook(page, "overview-dark.png", {
      mask: [page.locator(".classic-live-sync"), page.locator("canvas")],
      maxDiffPixels: MAX_DIFF_PIXELS,
      animations: "disabled",
    });
  });

  test("mobile overview", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDashboard(page);
    await captureLook(page, "overview-mobile.png", {
      mask: [page.locator(".classic-live-sync"), page.locator("canvas")],
      maxDiffPixels: MAX_DIFF_PIXELS,
      animations: "disabled",
      fullPage: true,
    });
  });

  // The sign-in screen is its own surface and must carry the same look.
  test("sign in", async ({ page }) => {
    const json = (route: Route, body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    await page.route("**/api/v1/**", (r) => json(r, {}));
    await page.route("**/api/v1/auth/session", (r) => json(r, { error: "unauthorized" }, 401));
    await page.route("**/api/v1/setup/status", (r) => json(r, { is_configured: true }));
    await freezeClock(page);
    await page.goto("/");
    await page.waitForSelector("input[type=password]", { timeout: 15_000 });
    await page.waitForTimeout(400);
    await captureLook(page, "sign-in.png", {
      maxDiffPixels: MAX_DIFF_PIXELS,
      animations: "disabled",
    });
  });

  test("sign in on mobile", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const json = (route: Route, body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    await page.route("**/api/v1/**", (r) => json(r, {}));
    await page.route("**/api/v1/auth/session", (r) => json(r, { error: "unauthorized" }, 401));
    await page.route("**/api/v1/setup/status", (r) => json(r, { is_configured: true }));
    await freezeClock(page);
    await page.goto("/");
    await page.waitForSelector("input[type=password]", { timeout: 15_000 });
    await page.waitForTimeout(400);
    await captureLook(page, "sign-in-mobile.png", {
      maxDiffPixels: MAX_DIFF_PIXELS,
      animations: "disabled",
    });
  });

  test("mobile navigation drawer", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDashboard(page);
    // Two navigation toggles exist: the one DashboardApp renders and the one
    // MobileNavigationBehavior mounts on top of it. Drive the visible one.
    const menu = page.locator(".dashboard-menu:visible").first();
    await menu.waitFor({ state: "visible" });
    await menu.click();
    await page.waitForTimeout(400);
    await captureLook(page, "mobile-drawer.png", {
      mask: [page.locator(".classic-live-sync"), page.locator("canvas")],
      maxDiffPixels: MAX_DIFF_PIXELS,
      animations: "disabled",
    });
  });
});
