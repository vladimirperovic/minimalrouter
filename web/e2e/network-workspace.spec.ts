import { expect, test, type Page } from "@playwright/test";
import type { RouterConfig } from "../src/api-types";
import {
  CONFIG,
  SYSTEM,
  HEALTH,
  GW_SUMMARY,
  GW_SETTINGS,
} from "./fixtures/router";
import { networkFixture } from "./fixtures/network";
import { dismissConfirms } from "./fixtures/confirm";

async function setup(page: Page) {
  const config = structuredClone(CONFIG) as RouterConfig;
  config.dns = { records: [{ name: "nas.lan", ip: "192.168.1.20" }] };
  const lease = {
    hostname: "test-tablet",
    mac: "02:00:00:00:00:50",
    ip_address: "192.168.1.150",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  };
  const state = {
    config,
    leases: [lease],
    writes: [] as RouterConfig[],
    requests: [] as string[],
    failed: "",
    unavailableLeases: false,
    pauses: [] as Array<{ ip: string; until_unix: number }>,
    heldPause: null as null | Promise<void>,
    pauseReads: 0,
  };
  await page.route("**/api/v1/**", async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    state.requests.push(`${request.method()} ${path}`);
    let body: unknown;
    const status = path === state.failed ? 503 : 200;
    if (status !== 200) body = { error: "Test service unavailable" };
    else if (path === "/api/v1/auth/session")
      body = { authenticated: true, csrf_token: "test" };
    else if (path === "/api/v1/config") {
      if (request.method() === "PUT") {
        const candidate = request.postDataJSON() as RouterConfig;
        state.writes.push(candidate);
        Object.assign(config, candidate, { revision: candidate.revision + 1 });
        body = { state: "Committed", id: "test", config };
      } else body = config;
    } else if (path === "/api/v1/config/preview")
      body = {
        changes: ["DHCP / DNS"],
        network_changes: ["Lease duration: 12h → 24h"],
        risk: "medium",
        requires_confirmation: false,
      };
    else if (path === "/api/v1/system")
      body = {
        ...SYSTEM,
        runtime: { ...SYSTEM.runtime, dhcp_leases: state.leases },
      };
    else if (path === "/api/v1/health") body = HEALTH;
    else if (path === "/api/v1/gateway/summary") body = GW_SUMMARY;
    else if (path === "/api/v1/gateway/settings") body = GW_SETTINGS;
    else if (path === "/api/v1/devices/pauses") {
      state.pauseReads++;
      body = { pauses: [...state.pauses] };
      if (state.heldPause) {
        const held = state.heldPause;
        state.heldPause = null;
        await held;
      }
    } else if (path === "/api/v1/devices/pause") {
      const data = request.postDataJSON();
      state.pauses = [{ ip: data.ip, until_unix: 0 }];
      body = { pauses: state.pauses };
    } else if (path === "/api/v1/network/devices" && state.unavailableLeases) {
      body = {
        ...networkFixture(path, config, [])!,
        lease_status: {
          available: false,
          collected_at: new Date().toISOString(),
          error: "Lease file unavailable",
          truncated: false,
          rejected_entries: 0,
        },
      };
    } else body = networkFixture(path, config, state.leases) ?? {};
    await route
      .fulfill({
        status,
        contentType: "application/json",
        body: JSON.stringify(body),
      })
      .catch(() => {});
  });
  return state;
}

test("monthly totals, recent traffic and new addresses follow the router's inventory", async ({ page }, testInfo) => {
  const state = await setup(page);
  state.config.accounting = { enabled: true, retention_months: 13 };
  const now = Date.parse("2026-10-01T00:02:00Z") / 1000;
  let available = true;
  await page.route("**/api/v1/network/devices", route => route.fulfill({ json: {
    ...networkFixture("/api/v1/network/devices", state.config, state.leases),
    updated_at: new Date(now * 1000).toISOString(),
    activity: { available, enabled: true, devices: [
      { address: "192.168.1.150", last_seen_epoch: now - 60, month_bytes: 2048, new_this_month: true },
      { address: "192.168.1.20", last_seen_epoch: now - 620, month_bytes: 4_194_304, new_this_month: false },
    ] },
  } }));
  await page.goto("/#network");
  const card = page.locator(".net-devices");
  const rows = card.locator(".net-device-row");
  await expect(rows).toHaveCount(2);
  await card.getByLabel("Sort devices").selectOption("traffic");
  await expect(rows.first()).toContainText("4.0 MB this month at this IP");
  await expect(rows.first()).toContainText("No current lease");
  await expect(rows.first().getByText(/Traffic sampled/)).toHaveCount(1);
  await expect(rows.first().getByRole("button", { name: "Pause Internet" })).toBeDisabled();
  await expect(rows.last()).toContainText("2 KB this month at this IP");
  await expect(rows.last()).toContainText("New IP this month");
  await expect(rows.last().getByTitle("Traffic in last 10 min")).toHaveText("Recent");
  await expect(rows.first().getByTitle("Traffic in last 10 min")).toHaveCount(0);
  const geometry = await card.evaluate(element => {
    const boxes = (selector: string) => Array.from(element.querySelectorAll(selector), item => {
      const { x, y, width, height } = item.getBoundingClientRect();
      return { x, y, width, height };
    });
    return {
      statuses: boxes(".net-device-state"),
      pauses: boxes(".net-device-actions .device-pause-control > button"),
      controls: boxes(".net-device-toolbar :is(input,select,button)"),
      actions: boxes(".net-device-row:last-child .net-device-actions button"),
      width: element.clientWidth,
    };
  });
  expect(geometry.statuses[0].x).toBeCloseTo(geometry.statuses[1].x, 0);
  expect(geometry.pauses[0].x).toBeCloseTo(geometry.pauses[1].x, 0);
  for (const control of geometry.controls) expect(control.height).toBeCloseTo(geometry.controls[0].height, 0);
  if (geometry.width >= 930) {
    for (const action of geometry.actions) expect(action.y).toBeCloseTo(geometry.actions[0].y, 0);
    for (const control of geometry.controls) expect(control.y).toBeCloseTo(geometry.controls[0].y, 0);
  }
  // Capture the whole card with the sticky header at the top of the document.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  const clip = await card.boundingBox();
  expect(clip).not.toBeNull();
  await page.screenshot({ path: testInfo.outputPath("monthly-traffic.png"), scale: "css", fullPage: true, clip: clip! });
  const filter = card.getByLabel("Filter devices");
  for (const value of ["recent", "new"]) {
    await filter.selectOption(value);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("test-tablet");
  }
  available = false;
  await card.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(card).toContainText("Traffic data unavailable");
  await expect(card.locator('option[value="seen"]')).toHaveJSProperty("disabled", true);
  await expect(rows).toHaveCount(0);
  await card.getByRole("button", { name: "Clear filters" }).click();
  await expect(filter).toHaveValue("all");
  await expect(card.getByRole("searchbox")).toBeFocused();
  await expect(rows).toHaveCount(1);
  await expect(rows).not.toContainText("this month");
  expect(state.requests.some(request => request.includes("/accounting"))).toBe(false);
  expect(state.writes).toHaveLength(0);
});

test("Find settings supports keyboard navigation and the device shortcut without writing configuration", async ({ page, isMobile }) => {
  const state = await setup(page);
  await page.goto("/#network");
  const menu = page.getByRole("button", { name: "Open navigation" });
  if (isMobile) await menu.click();
  const trigger = page.getByRole("button", { name: "Find settings" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "Find settings" });
  const search = dialog.getByRole("searchbox");
  await expect(search).toBeFocused();
  await search.fill("missing-feature");
  await expect(dialog).toContainText("No matching pages");
  await search.fill("vpn");
  await search.press("ArrowDown");
  await expect(dialog.getByRole("button", { name: /WireGuard/ })).toBeFocused();
  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(search).toBeVisible();
  await page.mouse.click(4, 4);
  await expect(dialog).toBeHidden();
  await page.keyboard.press("Control+k");
  await expect(search).toHaveValue("");
  await search.fill("system health");
  await search.press("Enter");
  await expect(page.locator("#dashboard-title")).toHaveText("Overview");
  await expect(page.locator('.dashboard-navigation [aria-current="page"]')).toHaveAttribute("href", "#overview");
  await page.keyboard.press("Control+k");
  await search.fill("reservations");
  await search.press("Enter");
  await expect(page.locator("#network-devices-title")).toBeFocused();
  await expect(page.locator("#network-devices-title")).toBeInViewport();
  await expect(page).toHaveURL(/#network$/);
  expect(state.writes).toHaveLength(0);
});

test("search opens appearance and account controls without changing preferences or signing out", async ({ page }) => {
  const state = await setup(page);
  await page.goto("/#network");
  await expect(page.locator("#network-devices-title")).toBeAttached();
  const search = page.getByRole("searchbox", { name: "Search pages and settings" });
  await page.keyboard.press("Control+k");
  await search.fill("dark mode");
  await search.press("Enter");
  await expect(page.getByLabel("Appearance preferences")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Appearance preferences")).toBeHidden();
  await page.keyboard.press("Control+k");
  await search.fill("sign out");
  await search.press("Enter");
  await expect(page.getByRole("button", { name: "Change password" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden();
  expect(state.requests.filter(path => path.startsWith("POST"))).toEqual([]);
});

test("copy addresses locally and handle denied clipboard permission", async ({ page }) => {
  const state = await setup(page);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (text: string) => {
        if (text.includes(":")) throw new Error("Permission denied");
        document.body.dataset.copied = text;
      } },
    });
  });
  await page.goto("/#network");
  const row = page.locator(".net-device-row");
  await row.getByRole("button", { name: "Copy IP 192.168.1.150" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", "192.168.1.150");
  await expect(row).toContainText("Copied");
  await row.getByRole("button", { name: "Copy MAC 02:00:00:00:00:50" }).click();
  await expect(row).toContainText("copy it manually");
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("02:00:00:00:00:50");
  await expect(row).toContainText("02:00:00:00:00:50");
  expect(state.writes).toHaveLength(0);
});

test("top traffic opens the exact device without putting its IP in history", async ({ page, isMobile }) => {
  const state = await setup(page);
  state.config.accounting = { enabled: true, retention_months: 13 };
  const address = "192.168.1.15";
  state.leases.push({ ...state.leases[0], hostname: "printer", ip_address: address, mac: "02:00:00:00:00:15" });
  await page.route("**/api/v1/accounting/insights?period=today", route => route.fulfill({ json: {
    available: true, enabled: true, period: "today", points: [{ samples: 1 }],
    collected_at: new Date().toISOString(), devices: [{ hostname: "printer", address, total_bytes: 4096 }],
  } }));
  await page.goto("/#overview");
  await page.getByRole("link", { name: "printer", exact: true }).click();
  await expect(page).toHaveURL(/\/#network$/);
  await expect(page.getByRole("heading", { name: "Devices & reservations" })).toBeInViewport();
  const input = page.getByLabel("Search devices", { exact: true });
  await expect(input).toHaveValue(address);
  await expect(page.locator(".net-device-identity strong")).toHaveText(["printer"]);
  if (isMobile) await page.getByRole("button", { name: "Open navigation" }).click();
  await page.locator('.dashboard-navigation a[href="#network"]').click();
  await expect(input).toHaveValue("");
  await expect(page.locator(".net-device-row")).toHaveCount(2);
  await input.fill(address);
  await expect(page.locator(".net-device-row")).toHaveCount(2);
  await page.getByLabel("Filter devices").selectOption("reserved");
  await page.keyboard.press("Control+k");
  await page.getByRole("searchbox", { name: "Search pages and settings" }).fill("reservations");
  await page.keyboard.press("Enter");
  await expect(input).toHaveValue("");
  await expect(page.getByLabel("Filter devices")).toHaveValue("all");
  await expect(page.locator("#network-devices-title")).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/\/#overview$/);
  expect(state.writes).toHaveLength(0);
});

test("a conflicting reservation is searchable by the observed MAC and cannot be paused", async ({ page }) => {
  const state = await setup(page);
  state.config.dhcp.static_leases = [{
    id: "reserved", hostname: "reserved-host", ip_address: state.leases[0].ip_address, mac: "02:00:00:00:00:51",
  }];
  await page.goto("/#network");
  const card = page.locator(".net-devices");
  await card.getByLabel("Filter devices").selectOption("conflict");
  await card.getByLabel("Search devices").fill(state.leases[0].mac);
  await expect(card).toContainText("Address conflict");
  await expect(card).toContainText("reserved-host");
  await expect(card).toContainText("Observed lease belongs to 02:00:00:00:00:50");
  await expect(card.getByRole("button", { name: "Pause Internet" })).toBeDisabled();
  await expect(card.getByRole("button", { name: "Wake" })).toHaveCount(0);
  state.unavailableLeases = true;
  await card.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(card).toContainText("Previously observed lease");
  expect(state.writes).toHaveLength(0);
});

test("LAN draft detects a concurrent edit and never overwrites it with a fresh revision", async ({
  page,
}) => {
  const state = await setup(page);
  await page.goto("/#network");
  await page.locator('[name="dns_record_ip_0"]').fill("192.168.1.21");
  state.config.dns!.records[0].ip = "192.168.1.22";
  state.config.revision++;
  await page.getByRole("button", { name: "Save records", exact: true }).click();
  await expect(
    page
      .getByText(
        "These settings changed in another session. Your draft is kept.",
        { exact: false },
      )
      .first(),
  ).toBeVisible();
  await expect(page.locator('[name="dns_record_ip_0"]')).toHaveValue(
    "192.168.1.21",
  );
  expect(state.writes).toHaveLength(0);
  await page.getByRole("button", { name: "Load current settings" }).click();
  await expect(page.locator('[name="dns_record_ip_0"]')).toHaveValue(
    "192.168.1.22",
  );
});

test("network polling stops while hidden and retains explicitly stale lease observations", async ({
  page,
}) => {
  await page.clock.install();
  const state = await setup(page);
  await page.goto("/#network");
  await expect(page.locator(".net-device-row")).toContainText("test-tablet");
  const before = state.requests.filter((item) =>
    item.includes("network/devices"),
  ).length;
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: true,
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(90000);
  expect(
    state.requests.filter((item) => item.includes("network/devices")),
  ).toHaveLength(before);
  state.unavailableLeases = true;
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      value: false,
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.locator(".net-device-row")).toContainText(
    "Previously observed lease",
  );
  await expect(page.locator(".net-device-row")).toContainText("test-tablet");
  expect(state.requests.some((item) => item.includes("/accounting"))).toBe(
    false,
  );
  await page.evaluate(() => {
    location.hash = "firewall";
  });
  await expect(page.locator("#network")).toHaveCount(0);
  const after = state.requests.filter((item) =>
    item.includes("network/devices"),
  ).length;
  await page.clock.fastForward(90000);
  expect(
    state.requests.filter((item) => item.includes("network/devices")),
  ).toHaveLength(after);
});

test("pause controls distinguish loading, dismiss without a write and restore keyboard focus", async ({ page }) => {
  const state = await setup(page);
  let release!: () => void;
  state.heldPause = new Promise<void>(resolve => { release = resolve; });
  await page.goto("/#network");
  const card = page.locator(".net-devices");
  await expect(card.locator(".net-device-row")).toHaveCount(1);
  await expect(card.getByRole("button", { name: "Pause Internet" })).toBeDisabled();
  await expect(card).not.toContainText("pause state unavailable");
  release();
  const button = card.getByRole("button", { name: "Pause Internet" });
  const menu = card.getByRole("group", { name: "Pause duration" });
  await button.click();
  await expect(menu).toBeVisible();
  await expect(menu).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await menu.getByRole("button", { name: "1 hour" }).focus();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();
  await button.click();
  await card.getByRole("heading").click();
  await expect(menu).toBeHidden();
  await button.click();
  await card.getByRole("searchbox").focus();
  await expect(menu).toBeHidden();
  expect(state.requests.filter(path => path.startsWith("POST"))).toEqual([]);
  await button.click();
  await menu.getByRole("button", { name: "1 hour" }).click();
  await expect(card.getByRole("button", { name: "Resume" })).toBeFocused();
});

test("late pause reads cannot undo a newer operation and Wake failures are visible", async ({
  page,
}) => {
  await page.clock.install();
  const state = await setup(page);
  await page.goto("/#network");
  await expect(
    page.getByRole("button", { name: "Pause Internet", exact: true }),
  ).toBeEnabled();
  let release!: () => void;
  state.heldPause = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.clock.fastForward(31000);
  await expect.poll(() => state.pauseReads).toBe(2);
  await page
    .getByRole("button", { name: "Pause Internet", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Until resumed", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
  release();
  await expect(
    page.getByRole("button", { name: "Resume", exact: true }),
  ).toBeVisible();
  state.failed = "/api/v1/network/wol";
  await page.getByRole("button", { name: "Wake", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(
    "Test service unavailable",
  );
});

test("one reservation editor preserves cancellation, traps focus and uses the whole subnet", async ({
  page,
}) => {
  const state = await setup(page);
  state.config.lan.ip_address = "192.168.1.254";
  state.config.lan.cidr = "192.168.1.254/24";
  await dismissConfirms(page);
  await page.goto("/#network");
  await page
    .getByRole("button", { name: "Add reservation", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Reserved IPv4 address")).toHaveValue(
    "192.168.1.1",
  );
  await dialog.getByLabel("Device name").fill("new-device");
  await dialog.getByLabel("MAC address").fill("02:00:00:00:00:40");
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Tab");
    await expect
      .poll(() =>
        dialog.evaluate((node) => node.contains(document.activeElement)),
      )
      .toBe(true);
  }
  await dialog.getByRole("button", { name: "Reserve IP", exact: true }).click();
  await expect
    .poll(
      () =>
        state.requests.filter((item) => item.endsWith("/config/preview"))
          .length,
    )
    .toBe(1);
  await expect(dialog.getByLabel("Device name")).toHaveValue("new-device");
  expect(state.writes).toHaveLength(0);
  await expect(
    dialog.getByRole("button", { name: "Reserve IP", exact: true }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Add reservation", exact: true }),
  ).toBeFocused();
});

test("network layout uses shared fonts, keeps interfaces read-only and contains all content", async ({
  page,
}, testInfo) => {
  await setup(page);
  await page.goto("/#network");
  await expect(page.locator('[name="lan_interface"]')).toHaveAttribute(
    "readonly",
    "",
  );
  await expect(page.locator(".net-wan")).not.toHaveAttribute("open", "");
  expect(
    await page
      .locator("#network h2")
      .evaluate((node) => getComputedStyle(node).fontFamily.replaceAll('"', "")),
  ).toBe(
    await page
      .locator("#network")
      .evaluate((node) =>
        getComputedStyle(node).getPropertyValue("--font-display").trim().replaceAll('"', ""),
      ),
  );
  expect(
    await page
      .locator("#network")
      .evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("network-workspace.png"),
    fullPage: true,
  });
});

test("an existing pause can be resumed without a lease or traffic history", async ({ page }) => {
  const state = await setup(page);
  state.leases = [];
  state.unavailableLeases = true;
  state.pauses = [{ ip: "192.168.1.99", until_unix: 0 }];
  await page.route("**/api/v1/devices/resume", async route => {
    expect(route.request().postDataJSON().ip).toBe("192.168.1.99");
    state.pauses = [];
    await route.fulfill({ json: { pauses: [] } });
  });
  await page.goto("/#network");
  const row = page.locator(".net-device-row").filter({ hasText: "192.168.1.99" });
  await expect(row.getByRole("button", { name: "Resume", exact: true })).toBeEnabled();
  await row.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByText("Internet resumed for Paused address.")).toBeVisible();
});

test("a superseded address check cannot replace the current conflict result", async ({ page }) => {
  const state = await setup(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started = false;
  await page.route("**/api/v1/network/address-check**", async route => {
    const ip = new URL(route.request().url()).searchParams.get("ip");
    if (ip === "192.168.1.30") { started = true; await gate; }
    await route.fulfill({ json: { revision: state.config.revision, state: ip === "192.168.1.31" ? "conflict" : "no_known_conflict", conflicts: ["Address belongs to another device"], limitation: "No active scan." } }).catch(() => {});
  });
  await page.goto("/#network");
  await page.getByRole("button", { name: "Add reservation", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("MAC address").fill("02:00:00:00:00:70");
  await dialog.getByLabel("Reserved IPv4 address").fill("192.168.1.30");
  await dialog.getByRole("button", { name: "Check address", exact: true }).click();
  await expect.poll(() => started).toBe(true);
  await dialog.getByLabel("Reserved IPv4 address").fill("192.168.1.31");
  await dialog.getByRole("button", { name: "Check address", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText("Address belongs to another device");
  release();
  await expect(dialog.getByRole("status")).toContainText("Address belongs to another device");
  expect(state.writes).toHaveLength(0);
});
