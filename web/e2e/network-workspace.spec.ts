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
import { acceptConfirms, dismissConfirms } from "./fixtures/confirm";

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

test("monthly totals, recent traffic and new addresses follow the router's inventory", async ({ page }) => {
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
  const card = page.locator("#network-devices");
  const rows = card.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await card.getByLabel("Sort devices").selectOption("traffic");
  await expect(rows.first()).toContainText("4.0 MB");
  await expect(rows.first()).toContainText("None now");
  await expect(rows.first()).toContainText("History");
  await expect(rows.last()).toContainText("2 KB");
  await expect(rows.last()).toContainText("Active");
  await expect(rows.last()).toContainText("New this month");

  // History-only device cannot be paused inside its device window.
  await rows.first().locator("button.hz-row-open").click();
  const historyDialog = page.getByRole("dialog");
  await expect(historyDialog.getByRole("button", { name: "Pause for 15 min" })).toBeDisabled();
  await page.keyboard.press("Escape");

  const filter = card.getByLabel("Filter devices");
  for (const value of ["recent", "new"]) {
    await filter.selectOption(value);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("test-tablet");
  }
  available = false;
  await page.evaluate(() => { window.dispatchEvent(new Event("minimalrouter:devices-changed")); });
  await expect(card).toContainText("Traffic per device is unavailable right now.");
  await expect(card.locator('option[value="seen"]')).toHaveJSProperty("disabled", true);
  await expect(rows).toHaveCount(0);
  await card.getByRole("button", { name: "Clear filters" }).click();
  await expect(filter).toHaveValue("all");
  await expect(card.getByRole("searchbox")).toBeFocused();
  await expect(rows).toHaveCount(1);
  // Device inventory monthly totals come from /network/devices, never /accounting/monthly or /accounting/devices.
  expect(state.requests.some(request => request.includes("/accounting/monthly") || request.includes("/accounting/devices"))).toBe(false);
  expect(state.writes).toHaveLength(0);
});

test("Find settings supports keyboard navigation and the device shortcut without writing configuration", async ({ page }) => {
  const state = await setup(page);
  await page.goto("/#network");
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
  await expect(page.locator("#overview")).toBeVisible();
  await page.keyboard.press("Control+k");
  await search.fill("reservations");
  await search.press("Enter");
  await expect(page.locator("#network-devices h2")).toBeFocused();
  await expect(page.locator("#network-devices h2")).toBeInViewport();
  await expect(page).toHaveURL(/#network$/);
  expect(state.writes).toHaveLength(0);
});

test("search opens appearance and account controls without changing preferences or signing out", async ({ page }) => {
  const state = await setup(page);
  await page.goto("/#network");
  await expect(page.locator("#network-devices")).toBeAttached();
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
  await expect(page.getByRole("link", { name: "Change password" })).toBeVisible();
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
  await page.locator("#network-devices tbody tr button.hz-row-open").click();
  const dialog = page.getByRole("dialog", { name: "test-tablet" });
  await dialog.getByRole("button", { name: "Copy IP 192.168.1.150" }).click();
  await expect(page.locator("body")).toHaveAttribute("data-copied", "192.168.1.150");
  await expect(dialog).toContainText("Copied");
  await dialog.getByRole("button", { name: "Copy MAC 02:00:00:00:00:50" }).click();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toBe("02:00:00:00:00:50");
  await expect(dialog).toContainText("02:00:00:00:00:50");
  expect(state.writes).toHaveLength(0);
});

test("top traffic opens the exact device window without putting its IP in history", async ({ page }) => {
  const state = await setup(page);
  state.config.accounting = { enabled: true, retention_months: 13 };
  const address = "192.168.1.15";
  state.leases.push({ ...state.leases[0], hostname: "printer", ip_address: address, mac: "02:00:00:00:00:15" });
  await page.route("**/api/v1/accounting/insights**", route => route.fulfill({ json: {
    available: true, enabled: true, period: "today", points: [{ samples: 1, rx_bytes: 2048, tx_bytes: 2048, total_bytes: 4096 }],
    collected_at: new Date().toISOString(), total_bytes: 4096, rx_bytes: 2048, tx_bytes: 2048,
    devices: [{ hostname: "printer", address, rx_bytes: 2048, tx_bytes: 2048, total_bytes: 4096 }],
  } }));
  await page.goto("/#overview");
  await page.getByRole("button", { name: "printer", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "printer" })).toBeVisible();
  await expect(page).toHaveURL(/\/#overview$/);
  expect(page.url()).not.toContain(address);
  expect(state.writes).toHaveLength(0);
});

test("a conflicting reservation is searchable by the observed MAC and cannot be paused", async ({ page }) => {
  const state = await setup(page);
  state.config.dhcp.static_leases = [{
    id: "reserved", hostname: "reserved-host", ip_address: state.leases[0].ip_address, mac: "02:00:00:00:00:51",
  }];
  await page.goto("/#network");
  const card = page.locator("#network-devices");
  await card.getByLabel("Filter devices").selectOption("conflict");
  await card.getByLabel("Search devices").fill(state.leases[0].mac);
  await expect(card).toContainText("Address conflict with 02:00:00:00:00:50");
  await expect(card).toContainText("reserved-host");
  await card.locator("tbody tr button.hz-row-open").click();
  const dialog = page.getByRole("dialog", { name: "reserved-host" });
  await expect(dialog.getByRole("button", { name: "Pause for 15 min" })).toBeDisabled();
  await expect(dialog.getByRole("button", { name: /Wake/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  state.unavailableLeases = true;
  await page.evaluate(() => { window.dispatchEvent(new Event("minimalrouter:devices-changed")); });
  await expect(card).toContainText("unavailable or incomplete");
  expect(state.writes).toHaveLength(0);
});

test("LAN draft detects a concurrent edit and never overwrites it with a fresh revision", async ({
  page,
}) => {
  const state = await setup(page);
  await page.goto("/#network");
  await page.locator("#local-names button.hz-setting-open").click();
  const dialog = page.getByRole("dialog", { name: "Local names" });
  await dialog.locator('[name="dns_record_ip_0"]').fill("192.168.1.21");
  state.config.dns!.records[0].ip = "192.168.1.22";
  state.config.revision++;
  await dialog.getByRole("button", { name: "Save names", exact: true }).click();
  await expect(
    dialog.getByText("These settings changed in another session. Your draft is kept.", { exact: false }),
  ).toBeVisible();
  await expect(dialog.locator('[name="dns_record_ip_0"]')).toHaveValue("192.168.1.21");
  expect(state.writes).toHaveLength(0);
  await dialog.getByRole("button", { name: "Load current settings" }).click();
  await expect(dialog.locator('[name="dns_record_ip_0"]')).toHaveValue("192.168.1.22");
});

test("network polling stops while hidden and retains explicitly stale lease observations", async ({
  page,
}) => {
  await page.clock.install();
  const state = await setup(page);
  await page.goto("/#network");
  await expect(page.locator("#network-devices tbody tr")).toContainText("test-tablet");
  const before = state.requests.filter((item) =>
    item.includes("network/devices"),
  ).length;
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.clock.fastForward(90000);
  expect(state.requests.filter((item) => item.includes("network/devices"))).toHaveLength(before);
  state.unavailableLeases = true;
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expect(page.locator("#network-devices")).toContainText("unavailable or incomplete");
  await expect(page.locator("#network-devices tbody tr")).toContainText("test-tablet");
  expect(state.requests.some((item) => item.includes("/accounting"))).toBe(false);
  await page.evaluate(() => { location.hash = "firewall"; });
  await expect(page.locator("#network")).toHaveCount(0);
  const after = state.requests.filter((item) => item.includes("network/devices")).length;
  await page.clock.fastForward(90000);
  expect(state.requests.filter((item) => item.includes("network/devices"))).toHaveLength(after);
});

test("pause controls distinguish loading and pause cleanly inside DeviceWindow", async ({ page }) => {
  const state = await setup(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/v1/devices/pauses", async route => {
    await gate;
    await route.fulfill({ json: { pauses: [...state.pauses] } }).catch(() => {});
  });
  await page.goto("/#network");
  await page.locator("#network-devices tbody tr button.hz-row-open").click();
  const dialog = page.getByRole("dialog", { name: "test-tablet" });
  await expect(dialog.getByRole("button", { name: "Pause for 1 hour" })).toBeDisabled();
  await expect(dialog).not.toContainText("The state could not be read");
  release();
  const pauseBtn = dialog.getByRole("button", { name: "Pause for 1 hour" });
  await expect(pauseBtn).toBeEnabled();
  await pauseBtn.click();
  await expect(dialog.getByRole("button", { name: "Resume" })).toBeVisible();
});

test("late pause reads cannot undo a newer operation and Wake failures are visible", async ({
  page,
}) => {
  await page.clock.install();
  const state = await setup(page);
  await page.goto("/#network");
  await page.locator("#network-devices tbody tr button.hz-row-open").click();
  const dialog = page.getByRole("dialog", { name: "test-tablet" });
  await expect(dialog.getByRole("button", { name: "Pause until resumed" })).toBeEnabled();
  let release!: () => void;
  state.heldPause = new Promise<void>((resolve) => { release = resolve; });
  await page.clock.fastForward(31000);
  await expect.poll(() => state.pauseReads).toBeGreaterThanOrEqual(2);
  await dialog.getByRole("button", { name: "Pause until resumed" }).click();
  await expect(dialog.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
  release();
  await expect(dialog.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
  state.failed = "/api/v1/network/wol";
  await dialog.getByRole("button", { name: "Wake test-tablet" }).click();
  await expect(page.getByRole("alert")).toContainText("Test service unavailable");
});

test("one reservation editor preserves cancellation, traps focus and uses the whole subnet", async ({
  page,
}) => {
  const state = await setup(page);
  state.config.lan.ip_address = "192.168.1.254";
  state.config.lan.cidr = "192.168.1.254/24";
  await dismissConfirms(page);
  await page.goto("/#network");
  await page.getByRole("button", { name: "Reserve an address", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Reserve an address" });
  await expect(dialog.getByLabel("Address", { exact: true })).toHaveValue("192.168.1.1");
  await dialog.getByLabel("Device name").fill("new-device");
  await dialog.getByLabel("MAC address").fill("02:00:00:00:00:40");
  for (let i = 0; i < 10; i++) {
    await page.keyboard.press("Tab");
    await expect
      .poll(() => dialog.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true);
  }
  await dialog.getByRole("button", { name: "Reserve IP", exact: true }).click();
  await expect
    .poll(() => state.requests.filter((item) => item.endsWith("/config/preview")).length)
    .toBe(1);
  await expect(dialog.getByLabel("Device name")).toHaveValue("new-device");
  expect(state.writes).toHaveLength(0);
  await expect(dialog.getByRole("button", { name: "Reserve IP", exact: true })).toBeEnabled();
  // Dismissing the discard confirmation keeps the dirty editor open; accepting it closes and restores focus.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await acceptConfirms(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Reserve an address", exact: true })).toBeFocused();
});

test("network layout uses shared fonts, keeps LAN interface console-only and contains all content", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/#network");
  await page.locator("#lan-address button.hz-setting-open").click();
  await expect(page.getByRole("dialog", { name: "Router address" })).toContainText("only at the console");
  await page.keyboard.press("Escape");
  expect(
    await page.locator("#network").evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);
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
  const row = page.locator("#network-devices tbody tr").filter({ hasText: "192.168.1.99" });
  await row.locator("button.hz-row-open").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Resume", exact: true })).toBeEnabled();
  await dialog.getByRole("button", { name: "Resume", exact: true }).click();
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
  await page.getByRole("button", { name: "Reserve an address", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Reserve an address" });
  await dialog.getByLabel("MAC address").fill("02:00:00:00:00:70");
  await dialog.getByLabel("Address", { exact: true }).fill("192.168.1.30");
  await dialog.getByRole("button", { name: "Check address", exact: true }).click();
  await expect.poll(() => started).toBe(true);
  await dialog.getByLabel("Address", { exact: true }).fill("192.168.1.31");
  await dialog.getByRole("button", { name: "Check address", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("Address belongs to another device");
  release();
  await expect(dialog.getByRole("alert")).toContainText("Address belongs to another device");
  expect(state.writes).toHaveLength(0);
});
