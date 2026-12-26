import { test, expect, type Page } from "@playwright/test";
import { CONFIG, SYSTEM, HEALTH, GW_SUMMARY, GW_SETTINGS } from "./fixtures/router";

// At the confirmation deadline the router rolls a provisional change back on
// its own. The dashboard must stop offering to confirm that transaction rather
// than keep a "0s" banner whose button confirms nothing.
test("the confirmation banner clears itself after the router's automatic rollback", async ({ page }) => {
  let rolledBack = false;
  let verifiedConfiguration = false;
  const deadline = new Date(Date.now() + 4_000).toISOString();
  await page.addInitScript(() => localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now())));
  await page.route("**/api/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/config" && rolledBack) {
      verifiedConfiguration = true;
      return route.fulfill({ json: { ...CONFIG, revision: CONFIG.revision + 1 } });
    }
    if (path === "/api/v1/transactions/pending") {
      return route.fulfill({ json: rolledBack ? { pending: false }
        : { pending: true, id: "tx-provisional", state: "AwaitingConfirmation", confirmation_deadline: deadline } });
    }
    const responses: Record<string, unknown> = {
      "/api/v1/auth/session": { authenticated: true, csrf_token: "test" }, "/api/v1/config": CONFIG,
      "/api/v1/system": SYSTEM, "/api/v1/health": HEALTH, "/api/v1/gateway/summary": GW_SUMMARY,
      "/api/v1/gateway/settings": GW_SETTINGS, "/api/v1/gateway/history": { points: [] }, "/api/v1/snapshots": [],
      "/api/v1/devices/pauses": { pauses: [] }, "/api/v1/audit/events": { events: [] },
    };
    return route.fulfill({ json: responses[path] ?? {} });
  });
  await page.goto("/");
  const banner = page.getByRole("region", { name: "Pending network change" });
  await expect(banner).toBeVisible();
  rolledBack = true; // the router's deadline passes while the page stays open
  await expect(banner).toBeHidden({ timeout: 15_000 });
  await expect.poll(() => verifiedConfiguration).toBe(true);
});

test("a failed confirmation refreshes pending state and keeps the failure visible", async ({ page }) => {
  let pending = true;
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/v1/transactions/provisional/confirm") {
      pending = false;
      return route.fulfill({ status: 409, json: { error: "This change has already rolled back" } });
    }
    if (path === "/api/v1/transactions/pending") {
      return route.fulfill({ json: pending
        ? { pending, state: "AwaitingConfirmation", id: "provisional", confirmation_deadline: new Date(Date.now() + 60_000).toISOString() }
        : { pending } });
    }
    // A truncated status response must not prevent access confirmation.
    if (path === "/api/v1/system") return route.fulfill({ contentType: "application/json", body: "{" });
    const responses: Record<string, unknown> = {
      "/api/v1/auth/session": { authenticated: true, csrf_token: "test" }, "/api/v1/config": CONFIG,
      "/api/v1/health": HEALTH, "/api/v1/gateway/summary": GW_SUMMARY, "/api/v1/gateway/settings": GW_SETTINGS,
    };
    return route.fulfill({ json: responses[path] ?? {} });
  });
  await page.goto("/#qos");
  const confirm = page.getByRole("button", { name: "Confirm access" });
  await confirm.click();
  await expect(confirm).toHaveCount(0);
  await expect(page.getByText("This change has already rolled back")).toBeVisible();
});

async function pendingChange(page: Page, outcome: "lan" | "success" | "stale" | "unverified" | "read-only" | "mismatched") {
  const state = { id: outcome === "lan" ? "" : "tx-current", recovery: false, writes: [] as { path: string; token: string; body: string | null }[] };
  await page.addInitScript(() => localStorage.setItem("minimalrouter:wan-speed-estimate-attempt", String(Date.now())));
  await page.route("**/api/v1/**", route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/config/preview") {
      return route.fulfill({ json: { changes: ["LAN address"], risk: "high", requires_confirmation: true, rollback_seconds: 90 } });
    }
    if (path === "/api/v1/config" && request.method() === "PUT") {
      state.id = "tx-lan";
      return route.fulfill({ status: 202, json: { id: state.id, state: "AwaitingConfirmation", config: request.postDataJSON(), confirmation_deadline: new Date(Date.now() + 90_000).toISOString() } });
    }
    if (path === "/api/v1/transactions/pending") {
      return route.fulfill({ json: state.id ? {
        pending: true, id: state.id, state: state.recovery ? "RecoveryRequired" : "AwaitingConfirmation",
        // Deliberately put the router's wall clock years behind the browser.
        confirmation_deadline: "2001-01-01T00:00:00Z", remaining_ms: 60_000, rollback_available: !state.recovery,
        management_url: "https://192.168.1.2:8443/#network",
      } : { pending: false } });
    }
    if (path.startsWith("/api/v1/transactions/") && request.method() === "POST") {
      state.writes.push({ path, token: request.headers()["x-csrf-token"], body: request.postData() });
      if (outcome === "stale") {
        state.id = "tx-newer";
        return route.fulfill({ status: 409, json: { error: "This change is no longer awaiting confirmation" } });
      }
      if (outcome === "unverified") {
        state.recovery = true;
        return route.fulfill({ status: 503, json: { error: "Rollback could not be verified. Automatic rollback remains scheduled." } });
      }
      const id = state.id;
      state.id = "";
      return route.fulfill({ json: { id: outcome === "mismatched" ? "wrong-id" : id, state: "RolledBack" } });
    }
    const responses: Record<string, unknown> = {
      "/api/v1/auth/session": { authenticated: true, csrf_token: "test", read_only: outcome === "read-only" },
      "/api/v1/config": CONFIG, "/api/v1/system": { ...SYSTEM, recovery_required: state.recovery },
      "/api/v1/health": HEALTH, "/api/v1/gateway/summary": GW_SUMMARY, "/api/v1/gateway/settings": GW_SETTINGS,
    };
    return route.fulfill({ json: responses[path] ?? {} });
  });
  await page.goto(outcome === "lan" ? "/#network" : "/#qos");
  return state;
}

test("a provisional LAN address never appears saved after rollback", async ({ page }) => {
  const state = await pendingChange(page, "lan");
  const edit = page.getByRole("button", { name: "Change Router address" });
  await edit.click();
  const gateway = page.locator('input[name="lan_ip"]');
  const save = page.getByRole("button", { name: "Save address", exact: true });
  const address = page.locator("#lan-address");
  await gateway.fill("192.168.1.2");
  await save.click();
  await page.getByRole("button", { name: "Apply changes" }).click();
  const undo = page.getByRole("button", { name: "Roll back now" });
  await expect(undo).toBeInViewport();
  await expect(address).toContainText(CONFIG.lan.ip_address);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await undo.click();
  await page.getByRole("button", { name: "Restore previous settings" }).click();
  await expect(page.getByText("Previous settings restored and verified.")).toBeVisible();
  await edit.click();
  await expect(gateway).toHaveValue(CONFIG.lan.ip_address);
  await gateway.fill("192.168.1.3");
  await expect(save).toBeEnabled();
  await expect(address).toContainText(CONFIG.lan.ip_address);
  expect(state.writes.map(write => write.path)).toEqual(["/api/v1/transactions/tx-lan/rollback"]);
});

test("manual rollback uses router time, allows cancellation and verifies the transaction", async ({ page }) => {
  const state = await pendingChange(page, "success");
  const banner = page.getByRole("region", { name: "Pending network change" });
  const undo = banner.getByRole("button", { name: "Roll back now" });
  await expect(banner.getByRole("timer")).toHaveText(/^(60|5\d)$/);
  await expect(banner.getByRole("link")).toHaveAttribute("href", "https://192.168.1.2:8443/#network");
  await undo.click();
  await expect(banner.getByRole("link")).toHaveAttribute("href", "https://192.168.1.1:8443/#network");
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await banner.getByRole("button", { name: "Cancel" }).click();
  expect(state.writes).toEqual([]);
  await undo.click();
  await banner.getByRole("button", { name: "Restore previous settings" }).click();
  await expect(page.getByText("Previous settings restored and verified.")).toBeVisible();
  await expect(banner).toHaveCount(0);
  expect(state.writes).toEqual([{ path: "/api/v1/transactions/tx-current/rollback", token: "test", body: null }]);
});

test("a stale rollback cannot carry the review decision over to another change", async ({ page }) => {
  const state = await pendingChange(page, "stale");
  await page.getByRole("button", { name: "Roll back now" }).click();
  await page.getByRole("button", { name: "Restore previous settings" }).click();
  await expect(page.getByText("This change is no longer awaiting confirmation")).toBeVisible();
  await expect(page.getByRole("button", { name: "Roll back now" })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Restore previous settings" })).toHaveCount(0);
  expect(state.writes.map(write => write.path)).toEqual(["/api/v1/transactions/tx-current/rollback"]);
});

test("an unverified rollback shows recovery and keeps the timer without offering confirmation", async ({ page }) => {
  await pendingChange(page, "unverified");
  await page.getByRole("button", { name: "Roll back now" }).click();
  await page.getByRole("button", { name: "Restore previous settings" }).click();
  await expect(page.getByText(/Automatic rollback remains scheduled/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Reconcile now" })).toBeEnabled();
  await expect(page.getByRole("timer")).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm access" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Restore previous settings" })).toHaveCount(0);
});

test("a successful HTTP status with the wrong transaction ID cannot claim a verified rollback", async ({ page }) => {
  await pendingChange(page, "mismatched");
  await page.getByRole("button", { name: "Roll back now" }).click();
  await page.getByRole("button", { name: "Restore previous settings" }).click();
  await expect(page.getByText(/Rollback could not be verified/)).toBeVisible();
  await expect(page.getByText("Previous settings restored and verified.")).toHaveCount(0);
});

test("read-only sessions can watch the countdown without acting on it", async ({ page }) => {
  const state = await pendingChange(page, "read-only");
  await expect(page.getByRole("button", { name: "Roll back now" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Confirm access" })).toBeDisabled();
  await expect(page.getByRole("timer")).toBeVisible();
  expect(state.writes).toEqual([]);
});
