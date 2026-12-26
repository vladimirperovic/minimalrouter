import { test, expect, type Page } from "@playwright/test";
import type { SystemStatus } from "../src/api-types";
import type { FirmwareStatus, UpdateOperationState } from "../src/lib/updates";
import { CONFIG, SYSTEM, HEALTH, GW_SUMMARY, GW_SETTINGS } from "./fixtures/router";
import { networkFixture } from "./fixtures/network";
import { acceptConfirms, dismissConfirms, onConfirm } from "./fixtures/confirm";

async function router(page: Page, options: { auditFailed?: boolean; logoutFailed?: boolean; firmwareStatus?: FirmwareStatus; wgPreview?: { status?: number; server_key_configured?: boolean }; qos?: NonNullable<SystemStatus["runtime"]>["qos"] } = {}) {
  const config = structuredClone(CONFIG);
  const writes: Array<{ path: string; body: any }> = [];
  const wgPreview = { status: 200, server_key_configured: true as boolean | undefined, ...options.wgPreview };
  const firmware = { status: options.firmwareStatus, requests: 0 };
  let previews = 0;
  let documents = 0;
  page.on("request", request => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++; });
  await page.route("**/api/v1/**", async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    let body: any = {}, status = 200;
    if (request.method() !== "GET") writes.push({ path, body: request.postData() ? request.postDataJSON() : undefined });
    if (path === "/api/v1/auth/session") body = { authenticated: true, csrf_token: "test" };
    else if (path === "/api/v1/auth/logout") { if (options.logoutFailed) { status = 503; body = { error: "unavailable" }; } }
    else if (path === "/api/v1/auth/change-password") { status = 400; body = { error: "test deliberately does not change credentials" }; }
    else if (path === "/api/v1/config/preview") body = { changes: ["Synthetic test change"], risk: "medium", requires_confirmation: false };
    else if (path === "/api/v1/config") {
      if (request.method() === "PUT") { Object.assign(config, request.postDataJSON()); config.revision++; body = { id: "test", state: "Committed" }; }
      else {
        body = structuredClone(config);
        for (const [section, key] of [["wireguard", "private_key"], ["squid_proxy", "password"], ["cloudflare", "api_token"], ["wifi", "passphrase"], ["wg_client", "private_key"]]) {
          if (body[section]) body[section][key] = "[REDACTED]";
        }
        if (body.wg_client?.preshared_key) body.wg_client.preshared_key = "[REDACTED]";
      }
    } else if (path === "/api/v1/system") body = { ...SYSTEM, runtime: { ...SYSTEM.runtime, qos: options.qos } };
    else if (path === "/api/v1/health") body = HEALTH;
    else if (path === "/api/v1/gateway/summary") body = GW_SUMMARY;
    else if (path === "/api/v1/gateway/settings") body = GW_SETTINGS;
    else if (path === "/api/v1/snapshots") body = [];
    else if (path === "/api/v1/audit/events") { body = { events: [] }; if (options.auditFailed) status = 503; }
    else if (path === "/api/v1/wireguard/provisioning-preview") { previews++; status = wgPreview.status; body = { client_ip: "10.8.0.2", server_endpoint: "router.example.test:51820", server_key_configured: wgPreview.server_key_configured }; }
    else if (path === "/api/v1/firmware/status") { firmware.requests++; body = firmware.status ?? {}; }
    const network = networkFixture(path, config); if (network) body = network;
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  });
  return { config, writes, wgPreview, firmware, previews: () => previews, documents: () => documents };
}

test("read-only sign-in survives reload, keeps inspection available and ends at logout", async ({ page }) => {
  const r = await router(page);
  Object.assign(r.config.wireguard, { peers: [{ id: "desk", name: "Desk", enabled: true, public_key: "A".repeat(43) + "=" }] });
  let signedIn = false;
  let readOnly = false;
  await page.route("**/api/v1/setup/status", route => route.fulfill({ json: { is_configured: true } }));
  await page.route("**/api/v1/auth/session", route => route.fulfill(signedIn
    ? { json: { csrf_token: "session", authenticated: true, read_only: readOnly } }
    : { status: 401, json: {} }));
  await page.route("**/api/v1/auth/login", route => {
    signedIn = true;
    readOnly = route.request().postDataJSON().read_only === true;
    return route.fulfill({ json: { csrf_token: "session", success: true, read_only: readOnly } });
  });
  await page.route("**/api/v1/auth/logout", route => { signedIn = false; return route.fulfill({ json: {} }); });
  await page.goto("/#squid");
  const login = page.getByRole("button", { name: "Sign in", exact: true });
  const mode = page.getByLabel("Read-only session");
  await expect(mode).not.toBeChecked();
  await mode.check();
  await page.getByLabel("Password").fill("example-password");
  await login.click();
  const banner = page.getByText(/Read-only session\. Sign out/);
  await expect(banner).toBeVisible();
  expect(readOnly).toBe(true);
  const inspect = async (name: string, field: string) => {
    await page.getByRole("button", { name, exact: true }).click();
    await expect(page.getByRole("dialog").getByLabel(field, { exact: true })).toBeDisabled();
    await page.keyboard.press("Escape");
  };
  await expect(page.getByRole("button", { name: "Add a device" })).toBeDisabled();
  await inspect("Change Port and sign-in", "Port");
  await page.reload();
  await expect(banner).toBeVisible();
  await page.goto("/#network");
  await expect(page.getByRole("button", { name: "Reserve an address", exact: true })).toBeDisabled();
  await inspect("Change Automatic addresses", "Lease time");
  await page.goto("/#wifi");
  await inspect("Change Name", "Name of the network (SSID)");
  await inspect("Change Band and channel", "Radio interface");
  await page.goto("/#wireguard");
  await expect(page.getByRole("button", { name: "Add a device" })).toBeDisabled();
  await page.getByRole("button", { name: "Manage Desk" }).click();
  await expect(page.getByRole("button", { name: "Delete device" })).toBeDisabled();
  await page.getByRole("button", { name: "Close device details" }).click();
  await page.getByTitle("Account", { exact: true }).click();
  await expect(page.getByRole("link", { name: "Change password" })).toHaveCount(0);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(mode).not.toBeChecked();
  await page.getByLabel("Password").fill("example-password");
  await login.click();
  await page.getByRole("button", { name: "Manage Desk" }).click();
  await expect(page.getByRole("button", { name: "Delete device" })).toBeEnabled();
  await expect(banner).toHaveCount(0);
  expect(readOnly).toBe(false);
  expect(r.writes).toEqual([]);
});

test("read-only sign-in ends an unexpected administrator session on older firmware", async ({ page }) => {
  const r = await router(page);
  await page.route("**/api/v1/setup/status", route => route.fulfill({ json: { is_configured: true } }));
  await page.route("**/api/v1/auth/session", route => route.fulfill({ status: 401, json: {} }));
  await page.route("**/api/v1/auth/login", route => route.fulfill({ json: { csrf_token: "session", success: true } }));
  await page.goto("/");
  await page.getByLabel("Read-only session").check();
  await page.getByLabel("Password").fill("example-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toContainText("did not confirm a read-only session");
  await expect(page.locator("#dashboard-title")).toHaveCount(0);
  expect(r.writes.map(write => write.path)).toEqual(["/api/v1/auth/logout"]);
});

test("Squid client restrictions use LAN addresses and the normal change preview", async ({ page }) => {
  const r = await router(page);
  Object.assign(r.config.dhcp, { static_leases: [{ id: "desk", hostname: "Desk", mac: "02:00:00:00:00:44", ip_address: "192.168.1.44" }] });
  Object.assign(r.config.squid_proxy, { password: "[REDACTED]" });
  await page.goto("/#squid");
  const open = page.getByRole("button", { name: "Add a device" });
  await open.click();
  const panel = page.getByRole("dialog");
  const ip = panel.getByLabel("Address", { exact: true });
  const add = panel.getByRole("button", { name: "Add restriction" });
  for (const address of ["192.168.2.3", "192.168.1.1", "192.168.1.255"]) {
    await ip.fill(address);
    await add.click();
    await expect(panel.getByRole("alert")).toBeVisible();
  }
  expect(r.writes).toEqual([]);
  await panel.getByLabel("Known device").selectOption("192.168.1.44");
  await expect(ip).toHaveValue("192.168.1.44");
  await onConfirm(page, () => false, { once: true });
  await add.click();
  await expect.poll(() => r.writes.length).toBe(1);
  await expect(add).toBeEnabled();
  await expect(ip).toHaveValue("192.168.1.44");
  expect(r.config.squid_proxy.restricted_ips).toEqual([]);
  await acceptConfirms(page);
  await add.click();
  const client = { ip_address: "192.168.1.44", hostname: "Desk", enabled: true };
  await expect.poll(() => r.config.squid_proxy.restricted_ips).toEqual([client]);
  await expect(panel).toBeHidden();
  await open.click();
  await expect(ip).toHaveValue("");
  expect(r.config.squid_proxy).toMatchObject({ password: "[REDACTED]", enabled: false, username: "proxyadmin" });
  await ip.fill(client.ip_address);
  await add.click();
  await expect(panel.getByRole("alert")).toContainText("already");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await page.reload();
  const restrict = page.getByRole("switch", { name: "Restriction for 192.168.1.44" });
  await restrict.click();
  await expect.poll(() => r.config.squid_proxy.restricted_ips).toEqual([{ ...client, enabled: false }]);
  await expect(restrict).not.toBeChecked();
  await restrict.click();
  await expect.poll(() => r.config.squid_proxy.restricted_ips).toEqual([client]);
  await expect(restrict).toBeChecked();
  await page.getByRole("button", { name: "Remove restriction for 192.168.1.44" }).click();
  await expect.poll(() => r.config.squid_proxy.restricted_ips).toEqual([]);
  expect(r.writes.map(w => w.path.split("/").pop())).toEqual(["preview", ...Array(4).fill(["preview", "config"]).flat()]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

for (const [section, key, name, setting, opener, label] of [
  ["squid", "squid_proxy", "New password", "password", "Change Port and sign-in", "Save settings"],
  ["wifi", "wifi", "New password", "passphrase", "Change Password", "Save password"],
  ["cloudflare", "cloudflare", "Password or DDNS key", "api_token", "Set up Name and provider", "Save settings"],
] as const) {
  test(`Service settings preserve exact values and clear saved secrets on ${section}`, async ({ page }) => {
    const r = await router(page);
    Object.assign(r.config[key], { [setting]: "[REDACTED]" });
    await page.goto("/#" + section);
    const open = page.getByRole("button", { name: opener, exact: true });
    await open.click();
    const input = page.getByLabel(name, { exact: true });
    const save = page.getByRole("button", { name: label, exact: true });
    const value = " test-only-1234 ";
    await input.fill(value);
    await onConfirm(page, () => false, { once: true });
    await save.click();
    await expect.poll(() => r.writes.length).toBe(1);
    await expect(save).toBeEnabled();
    await expect(input).toHaveValue(value);
    await acceptConfirms(page);
    await save.click();
    await expect.poll(() => r.writes.find(w => w.path === "/api/v1/config")?.body[key][setting]).toBe(value);
    await expect(save).toBeHidden();
    await open.click();
    await expect(input).toHaveValue("");
    if (section === "wifi") {
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "Change Name", exact: true }).click();
      await page.getByLabel("Name of the network (SSID)").fill(" Test LAN ");
      await page.getByRole("button", { name: "Save name" }).click();
      await expect.poll(() => r.config.wifi.ssid).toBe(" Test LAN ");
      expect(r.config.wifi).toMatchObject({ passphrase: "[REDACTED]" });
    }
  });
}

test("QoS rejects incomplete speed results and applies suggestions only on confirmation", async ({ page }) => {
  const r = await router(page);
  Object.assign(r.config.qos, { algorithm: "fq_codel", download_limit_mbps: 77 });
  let result = {};
  await page.route("**/api/v1/qos/speedtest", route => route.fulfill({ json: result }));
  await page.goto("/#qos");
  const run = page.getByRole("button", { name: "Test speed", exact: true });
  await run.click();
  await expect(page.getByText(/No valid speed measurement/)).toBeVisible();
  result = { download_mbps: 200, upload_mbps: 50, suggested_download_mbps: 180, suggested_upload_mbps: 45 };
  await run.click();
  const apply = page.getByRole("button", { name: "Apply suggested and enable QoS" });
  const original = structuredClone(r.config.qos);
  await onConfirm(page, () => false, { once: true });
  await apply.click();
  await expect.poll(() => r.writes.length).toBe(1);
  await expect(apply).toBeEnabled();
  expect(r.config.qos).toEqual(original);
  await expect(page.getByText(/77 down, 20 up/)).toBeVisible();
  expect(r.config.qos.enabled).toBe(false);
  await acceptConfirms(page);
  await apply.click();
  await expect.poll(() => r.config.qos).toEqual({ enabled: true, algorithm: "fq_codel", download_limit_mbps: 180, upload_limit_mbps: 45 });
  await page.getByRole("button", { name: "Change Limits" }).click();
  await expect(page.getByLabel("Download limit (Mbps)", { exact: true })).toHaveValue("180");
});

test("DDNS identifies legacy Cloudflare settings and never carries a secret to another provider", async ({ page }) => {
  const r = await router(page);
  Object.assign(r.config.cloudflare, { ddns_provider: undefined, domain: "router.example.test", zone_name: "example.test" });
  await page.goto("/#cloudflare");
  const open = page.getByRole("button", { name: "Change Name and provider" });
  await open.click();
  await expect(page.getByRole("tab", { name: "Cloudflare" })).toHaveAttribute("aria-selected", "true");
  await page.getByLabel("API token", { exact: true }).fill("credential for the original provider");
  await page.getByRole("tab", { name: "No-IP" }).click();
  await expect(page.getByLabel("Password or DDNS key")).toHaveValue("");
  await page.getByLabel("Username", { exact: true }).fill("ddns-user");
  const save = page.getByRole("button", { name: "Save settings" });
  await save.click();
  await expect(page.getByText(/Enter the new provider credential/)).toBeVisible();
  expect(r.writes).toEqual([]);
  await page.getByLabel("Password or DDNS key").fill(" new credential ");
  await acceptConfirms(page);
  await save.click();
  await expect.poll(() => r.config.cloudflare).toMatchObject({ ddns_provider: "noip", api_token: " new credential ", ddns_enabled: false });
  await expect(page.getByRole("switch", { name: /Enable No-IP/ })).toBeEnabled();
  await open.click();
  await expect(page.getByLabel("Password or DDNS key")).toHaveValue("");
});

test("Wi-Fi validates UTF-8 byte limits and chooses legal channels on band change", async ({ page }) => {
  const r = await router(page);
  await page.goto("/#wifi");
  await acceptConfirms(page);
  await page.getByRole("button", { name: "Change Name", exact: true }).click();
  const ssid = page.getByLabel("Name of the network (SSID)");
  await ssid.fill("ž".repeat(17));
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(page.getByText(/1 to 32 bytes in UTF-8/)).toBeVisible();
  expect(r.writes).toEqual([]);
  await ssid.fill("ž".repeat(16));
  await page.getByRole("button", { name: "Save name" }).click();
  await expect(ssid).toBeHidden();
  await page.getByRole("button", { name: "Change Password" }).click();
  const password = page.getByLabel("New password", { exact: true });
  await password.fill("č".repeat(32));
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "12 to 63 bytes in UTF-8" })).toBeVisible();
  expect(r.writes).toHaveLength(2);
  await password.fill("č".repeat(8));
  await page.getByRole("button", { name: "Save password" }).click();
  await expect(password).toBeHidden();
  expect(r.config.wifi).toMatchObject({ ssid: "ž".repeat(16), passphrase: "č".repeat(8) });
  await page.getByRole("button", { name: "Change Band and channel" }).click();
  await page.getByText("2.4 GHz", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Channel 1", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Save radio" }).click();
  await expect.poll(() => r.config.wifi).toMatchObject({ channel: 1, band: "2.4ghz", ssid: "ž".repeat(16), passphrase: "[REDACTED]" });
});

test("WG and DDNS explain the disabled WAN prerequisite before any write", async ({ page }) => {
  const r = await router(page);
  r.config.wan.enabled = false;
  r.config.wireguard.enabled = false;
  r.config.cloudflare.domain = "router.example.test";
  await page.goto("/#wireguard");
  await expect(page.getByRole("switch", { name: "Enable WireGuard" })).toBeDisabled();
  await page.getByRole("button", { name: "Add the first device" }).click();
  await expect(page.getByRole("button", { name: "Generate and download" })).toBeDisabled();
  await expect(page.getByText("Turn on the Internet connection before adding a remote device.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator(".hz-power-note a").click();
  await expect(page.locator("#network")).toBeVisible();
  await page.goto("/#cloudflare");
  await expect(page.getByLabel("Enable No-IP Dynamic DNS")).toBeDisabled();
  await page.getByRole("button", { name: "Change Name and provider" }).click();
  await page.getByLabel("Hostname", { exact: true }).fill("dns.example.test");
  await expect(page.getByRole("button", { name: "Save settings" })).toBeEnabled();
  expect(r.writes).toEqual([]);
});

test("WG shows address allocation errors and leaves existing peers manageable", async ({ page }) => {
  const r = await router(page);
  r.config.cloudflare.domain = "router.example.test";
  Object.assign(r.config.wireguard, { peers: [{ id: "desk", name: "Desk", public_key: "A".repeat(43) + "=", enabled: true, allowed_ips: ["10.8.0.2/32"] }] });
  await page.route("**/wireguard/provisioning-preview", route => route.fulfill({ status: 409, json: { server_key_configured: true, error: "No free addresses" } }));
  await page.goto("/#wireguard");
  await page.getByRole("button", { name: "Add a device" }).click();
  await expect(page.getByText("No free addresses")).toBeVisible();
  await expect(page.getByRole("button", { name: "Generate and download" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Manage Desk" }).click();
  await expect(page.getByRole("button", { name: "Delete device" })).toBeEnabled();
  expect(r.writes).toEqual([]);
});

test("WG client keeps the remote key, clears the new private key and allows explicit PSK removal", async ({ page }) => {
  const r = await router(page);
  const remote = "A".repeat(43) + "=";
  Object.assign(r.config.wg_client, { public_key: remote, endpoint: "peer.example.test:51820", address: "10.7.0.2/32", allowed_ips: ["10.7.0.0/24"], preshared_key: "[REDACTED]" });
  await page.route("**/wireguard/client/keys", route => route.fulfill({ json: { private_key: "test-only-private", public_key: "test-only-public" } }));
  await page.goto("/#wireguard");
  const open = page.getByRole("button", { name: "Change Outbound tunnel" });
  await open.click();
  const save = page.getByRole("button", { name: "Save client tunnel" });
  await page.getByRole("button", { name: "Generate key pair" }).click();
  await expect(page.getByText("test-only-public", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Remote public key")).toHaveValue(remote);
  await acceptConfirms(page);
  await save.click();
  await expect.poll(() => r.config.wg_client).toMatchObject({ private_key: "test-only-private", public_key: remote, preshared_key: "[REDACTED]" });
  await expect(save).toBeHidden();
  await open.click();
  await expect(page.getByLabel("Local private key")).toHaveValue("");
  await page.getByLabel("Remove stored preshared key").check();
  await expect(page.getByLabel("Preshared key (optional)")).toBeDisabled();
  await save.click();
  await expect.poll(() => r.config.wg_client).toMatchObject({ preshared_key: "", private_key: "[REDACTED]" });
});

test("WG one-time peer download closes on navigation and after deleting the peer", async ({ page, isMobile }) => {
  const r = await router(page);
  r.config.cloudflare.domain = "router.example.test";
  const peer = { id: "one-time", name: "Travel", public_key: "test-only", enabled: true, allowed_ips: ["10.8.0.2/32"] };
  Object.assign(r.config.wireguard, { peers: [peer] });
  let issued = 0;
  await page.route("**/wireguard/peers/one-time/configuration", async route => {
    peer.public_key = "test-only-" + ++issued;
    r.config.revision++;
    await route.fulfill({ json: { peer, client_config: "test-only", tx: { state: "Committed" } } });
  });
  await page.route("**/wireguard/peers/one-time", async route => {
    expect(route.request().method()).toBe("DELETE");
    r.config.wireguard.peers = [];
    r.config.revision++;
    await route.fulfill({ json: { tx: { state: "Committed" } } });
  });
  await acceptConfirms(page);
  await page.goto("/#wireguard");
  const manage = page.getByRole("button", { name: "Manage Travel" });
  const generate = page.getByRole("button", { name: "New configuration" });
  const artifact = page.locator("#wg-issued");
  await manage.click();
  await generate.click();
  await expect(artifact).toBeVisible();
  await openSection(page, isMobile, "#network");
  await openSection(page, isMobile, "#wireguard");
  await expect(manage).toBeVisible();
  await expect(artifact).toHaveCount(0);
  await manage.click();
  await generate.click();
  await expect(artifact).toBeVisible();
  expect(issued).toBe(2);
  await manage.click();
  await page.getByRole("button", { name: "Delete device" }).click();
  await expect(artifact).toHaveCount(0);
  await expect(manage).toHaveCount(0);
});

test("failed sign out stays honest and does not display a signed-out session", async ({ page }) => {
  await router(page, { logoutFailed: true }); await page.goto("/#network");
  await page.getByTitle("Account", { exact: true }).click(); await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByText(/Sign out failed \(503\)/)).toBeVisible();
  await expect(page.locator("#dashboard-title")).toBeVisible();
  await page.reload(); await expect(page.locator("#dashboard-title")).toBeVisible();
});

test("password change preserves every character and retains a failed form", async ({ page }) => {
  const r = await router(page); await page.goto("/#network");
  await page.getByTitle("Account", { exact: true }).click(); await page.getByRole("link", { name: "Change password", exact: true }).click();
  await page.locator('[name="old_password"]').fill(" old-password ");
  await page.locator('[name="new_password"]').fill(" new-password-123 ");
  await page.locator('[name="confirm_password"]').fill(" new-password-123 ");
  await page.getByRole("button", { name: "Change password", exact: true }).click();
  await expect.poll(() => r.writes.find(w => w.path.endsWith("change-password"))?.body).toEqual({ old_password: " old-password ", new_password: " new-password-123 " });
  await expect(page.locator('[name="old_password"]')).toBeVisible();
});

test("Enter applies DHCP and WAN independently and refreshes canonical settings", async ({ page }) => {
  const r = await router(page); await acceptConfirms(page); await page.goto("/#network");
  const pool = page.getByRole("button", { name: "Change Automatic addresses" });
  await pool.click();
  const lease = page.getByLabel("Lease time", { exact: true });
  await lease.fill("24");
  await lease.press("Enter");
  await expect.poll(() => r.config.dhcp.lease_time).toBe("24h");
  expect(r.config.wan.username).toBe("isp");
  await expect(lease).toBeHidden();
  await page.getByRole("button", { name: "Change Internet line" }).click();
  await page.locator('[name="pppoe_username"]').fill("new-wan");
  await page.getByRole("button", { name: "Save line", exact: true }).click();
  await expect.poll(() => r.config.wan.username).toBe("new-wan");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await pool.click();
  await expect(lease).toHaveValue("24");
  expect(r.config.dhcp.lease_time).toBe("24h");
});

test("audit failure is unknown activity, not zero incidents", async ({ page }) => {
  await router(page, { auditFailed: true }); await page.goto("/#security");
  await expect(page.getByText(/The log could not be read/)).toBeVisible();
  await expect(page.getByText("No failed sign-in in the last day", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Activity unknown", { exact: true })).toBeVisible();
});

test("WG detail modal contains Tab focus and restores its trigger", async ({ page }) => {
  const r = await router(page); (r.config.wireguard.peers as any[]).push({ id: "peer-test", name: "Test peer", public_key: "A".repeat(43) + "=", enabled: true, allowed_ips: ["10.8.0.2/32"] });
  await page.goto("/#wireguard"); const trigger = page.getByRole("button", { name: "Manage Test peer", exact: true }); await trigger.click();
  const dialog = page.getByRole("dialog"); await expect(dialog).toBeVisible();
  for (let i = 0; i < 5; i++) { await page.keyboard.press("Tab"); await expect.poll(() => dialog.evaluate(e => e.contains(document.activeElement))).toBe(true); }
  await page.keyboard.press("Shift+Tab"); await expect.poll(() => dialog.evaluate(e => e.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape"); await expect(dialog).toHaveCount(0); await expect(trigger).toBeFocused();
});

test("provisioning preview polls only on the visible WG page", async ({ page, isMobile }) => {
  await page.clock.install(); const r = await router(page); await page.goto("/#network"); await expect(page.locator("#network")).toBeVisible();
  await page.clock.fastForward(16_000); expect(r.previews()).toBe(0);
  await openSection(page, isMobile, "#wireguard"); await expect.poll(r.previews).toBe(1);
  await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: true }); document.dispatchEvent(new Event("visibilitychange")); });
  await page.clock.fastForward(31_000); expect(r.previews()).toBe(1);
  await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: false }); document.dispatchEvent(new Event("visibilitychange")); });
  await expect.poll(r.previews).toBe(2);
});

test("Recovery renders once directly and after navigation, in both appearances", async ({ page, isMobile }) => {
  await router(page); await page.goto("/#recovery");
  for (let i = 0; i < 2; i++) {
    await expect(page.locator("#recovery #rec-backup")).toHaveCount(1);
    await expect(page.getByText(/Keep an encrypted copy off the router/)).toBeVisible();
    await page.getByTitle("Appearance", { exact: true }).click();
    await page.locator(`input[name="dashboard-design"][value="${i ? "horizon" : "silver"}"]`).locator("..").click();
    await page.keyboard.press("Escape");
    await openSection(page, isMobile, "#security"); await expect(page.locator("#rec-backup")).toHaveCount(0);
    await openSection(page, isMobile, "#recovery");
  }
});

function firmwareStatus(id: string, state: UpdateOperationState, running: string, target: string): FirmwareStatus {
  return { enabled: true, running_version: running, current_version: running, operation: { id, state, from_version: "0.1.4", target_version: target } };
}

async function pauseBrowserClock(page: Page) {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T01:00:00Z"));
  // Switching between idle and active starts another immediate request.
  // Observe the timeout armed in useVisiblePolling's finally block after
  // the firmware body has been consumed, including on a reloaded page.
  await page.addInitScript(() => {
    const json = Response.prototype.json;
    Response.prototype.json = async function () {
      const body = await json.call(this);
      if (this.url.endsWith("/api/v1/firmware/status")) {
        const timers: Window = window;
        const schedule = timers.setTimeout;
        timers.setTimeout = (handler, delay, ...args) => {
          const timer = schedule(handler, delay, ...args);
          if (delay === 3000 || delay === 60000) {
            timers.setTimeout = schedule;
            document.documentElement.dataset.firmwarePoll = String(delay);
          }
          return timer;
        };
      }
      return body;
    };
  });
}

async function openUpdates(page: Page) {
  await page.getByTitle("Account", { exact: true }).click();
  await page.getByRole("button", { name: "Software update", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Software update" })).toBeVisible();
}

async function openSection(page: Page, isMobile: boolean | undefined, hash: string) {
  const link = page.locator(`main nav a[href="${hash}"]`);
  if (await link.isVisible()) await link.click();
  else if (isMobile) await page.locator(`nav[aria-label="Router places"] a[href="${hash}"]`).click();
  else await page.goto("/" + hash);
  await expect(page.locator(hash)).toBeVisible();
}

async function advanceFirmwarePoll(page: Page, r: Awaited<ReturnType<typeof router>>, status: FirmwareStatus, interval: number, options: { expectReload?: boolean } = {}) {
  await expect(page.locator("html")).toHaveAttribute("data-firmware-poll", String(interval));
  await page.evaluate(() => { delete document.documentElement.dataset.firmwarePoll; });
  const prior = r.firmware.requests; r.firmware.status = status;
  await page.clock.runFor(interval);
  await expect.poll(() => r.firmware.requests).toBeGreaterThan(prior);
  // A completed update may replace the document during runFor. Those callers
  // assert the exact reload count; its transient dialog need not still exist.
  if (!options.expectReload) await expect(page.locator(".hz-update .hz-readings > div").filter({ hasText: "Running now" }).locator("dd")).toHaveText(status.running_version!);
}

test("firmware initial historical success never reloads or clears a new upload draft", async ({ page }) => {
  await pauseBrowserClock(page);
  const r = await router(page, { firmwareStatus: firmwareStatus("old", "succeeded", "v0.1.4", "0.1.4") });
  await page.goto("/#network"); await openUpdates(page);
  await page.getByText("Install a signed build from a file", { exact: true }).click();
  await page.locator('[name="manifest"]').setInputFiles({ name: "new.manifest.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await page.locator('[name="archive"]').setInputFiles({ name: "new.tar.gz", mimeType: "application/gzip", buffer: Buffer.from("test-only") });
  await page.clock.runFor(2000); expect(r.documents()).toBe(1);
  await expect(page.locator("html")).toHaveAttribute("data-firmware-poll", "60000");
  const requests = r.firmware.requests; await page.clock.runFor(60000);
  await expect.poll(() => r.firmware.requests).toBeGreaterThan(requests);
  await page.clock.runFor(2000); expect(r.documents()).toBe(1);
  expect(await page.locator('[name="manifest"]').evaluate((e: HTMLInputElement) => e.files?.[0]?.name)).toBe("new.manifest.json");
  expect(await page.locator('[name="archive"]').evaluate((e: HTMLInputElement) => e.files?.[0]?.name)).toBe("new.tar.gz");
  expect(await page.evaluate(() => sessionStorage.getItem("minimalrouter:completed-update-reload"))).toBeNull();
});

test("firmware observed completion reloads once only on its running target and supports sequential updates", async ({ page }) => {
  await pauseBrowserClock(page);
  const r = await router(page, { firmwareStatus: firmwareStatus("first", "checking_health", "0.1.4", "0.1.5") });
  await page.goto("/#network"); await openUpdates(page);
  await expect(page.getByText("Checking the new version", { exact: true })).toBeVisible();
  await advanceFirmwarePoll(page, r, firmwareStatus("first", "succeeded", "0.1.4", "0.1.5"), 3000);
  await expect(page.getByText("Update complete", { exact: true })).toBeVisible();
  await page.clock.runFor(2000); expect(r.documents()).toBe(1);
  await advanceFirmwarePoll(page, r, firmwareStatus("first", "succeeded", "v0.1.5", "0.1.5"), 60000, { expectReload: true });
  // The rendered version can precede React's reload effect. Keep the fake
  // clock moving while waiting, so a later effect is not frozen indefinitely.
  await expect.poll(async () => { await page.clock.runFor(1000); return r.documents(); }).toBe(2);
  // A newly loaded page may still be waiting for React's lazy page timer.
  await expect.poll(async () => { await page.clock.runFor(100); return page.locator("#dashboard-title").isVisible(); }).toBe(true);
  await page.clock.runFor(2000); expect(r.documents()).toBe(2);
  await openUpdates(page);
  await expect(page.locator(".hz-update .hz-readings > div").filter({ hasText: "Running now" }).locator("dd")).toHaveText("v0.1.5");
  await advanceFirmwarePoll(page, r, firmwareStatus("second", "queued", "v0.1.5", "0.1.6"), 60000);
  await expect(page.getByText("Preparing", { exact: true })).toBeVisible();
  await advanceFirmwarePoll(page, r, firmwareStatus("second", "succeeded", "v0.1.6", "0.1.6"), 3000, { expectReload: true });
  await expect.poll(async () => { await page.clock.runFor(1000); return r.documents(); }).toBe(3);
  // A newly loaded page may still be waiting for React's lazy page timer.
  await expect.poll(async () => { await page.clock.runFor(100); return page.locator("#dashboard-title").isVisible(); }).toBe(true);
  await page.clock.runFor(2000); expect(r.documents()).toBe(3);
  await openUpdates(page);
  await expect(page.locator(".hz-update .hz-readings > div").filter({ hasText: "Running now" }).locator("dd")).toHaveText("v0.1.6");
});

test("firmware another-tab completion between idle polls reloads on the running-version transition", async ({ page }) => {
  await pauseBrowserClock(page);
  const r = await router(page, { firmwareStatus: firmwareStatus("old", "succeeded", "0.1.4", "0.1.4") });
  await page.goto("/#network"); await openUpdates(page);
  await advanceFirmwarePoll(page, r, firmwareStatus("other-tab", "succeeded", "v0.1.5", "0.1.5"), 60000, { expectReload: true });
  await expect.poll(async () => { await page.clock.runFor(1000); return r.documents(); }).toBe(2);
  // A newly loaded page may still be waiting for React's lazy page timer.
  await expect.poll(async () => { await page.clock.runFor(100); return page.locator("#dashboard-title").isVisible(); }).toBe(true);
  await page.clock.runFor(2000); expect(r.documents()).toBe(2);
});

test("firmware unmount cancels a scheduled reload without consuming its persistent claim", async ({ page }) => {
  await pauseBrowserClock(page);
  const r = await router(page, { firmwareStatus: firmwareStatus("new", "checking_health", "0.1.4", "0.1.5") });
  await page.goto("/#network"); await openUpdates(page);
  await advanceFirmwarePoll(page, r, firmwareStatus("new", "succeeded", "0.1.5", "0.1.5"), 3000);
  await expect(page.getByText("Update complete", { exact: true })).toBeVisible();
  await page.getByRole("dialog").locator("header button").click();
  await page.getByTitle("Account", { exact: true }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeVisible();
  await page.clock.runFor(2000); expect(r.documents()).toBe(1);
  expect(await page.evaluate(() => sessionStorage.getItem("minimalrouter:completed-update-reload"))).toBeNull();
});

for (const outcome of ["failed", "rolling_back", "rolled_back", "recovery_required"] as const) {
  test(`firmware ${outcome} never reloads even if target briefly became running`, async ({ page }) => {
    await pauseBrowserClock(page);
    const r = await router(page, { firmwareStatus: firmwareStatus("new", "activating", "0.1.4", "0.1.5") });
    await page.goto("/#network"); await openUpdates(page);
    await advanceFirmwarePoll(page, r, firmwareStatus("new", outcome, "0.1.5", "0.1.5"), 3000);
    await page.clock.runFor(2000); expect(r.documents()).toBe(1);
  });
}

test("cancelling reservation preview retains the input and sends no PUT", async ({ page }) => {
  const r = await router(page); await dismissConfirms(page); await page.goto("/#network");
  await page.getByRole("button", { name: "Reserve an address", exact: true }).click();
  const editor = page.getByRole("dialog");
  await editor.getByLabel("Device name", { exact: true }).fill("test-draft");
  await editor.getByLabel("MAC address", { exact: true }).fill("02:00:00:00:01:50");
  await editor.getByLabel("Address", { exact: true }).fill("192.168.1.20");
  await editor.getByRole("button", { name: "Reserve IP", exact: true }).click();
  await expect.poll(() => r.writes.filter(w => w.path.endsWith("/preview")).length).toBe(1);
  await expect(editor.getByLabel("Device name", { exact: true })).toHaveValue("test-draft");
  expect(r.writes.filter(w => w.path === "/api/v1/config")).toHaveLength(0);
});

for (const [label, qos] of [
  ["QoS unavailable", undefined],
  ["QoS unavailable", { available: false, devices: [] }],
  ["QoS Not applied", { available: true, devices: [] }],
  ["QoS Active", { available: true, devices: [
    { interface: "ppp0", kind: "cake", root: true },
    { interface: "ppp0", kind: "ingress", root: false },
    { interface: "ifb0", kind: "cake", root: true },
  ] }],
] as const) {
  test(`QoS card uses runtime evidence: ${label} (${qos?.available ?? "absent"})`, async ({ page }) => {
    const r = await router(page, { qos: qos && { available: qos.available, devices: [...qos.devices] } });
    r.config.qos.enabled = true; r.config.qos.algorithm = "cake"; r.config.wan.enabled = true;
    await page.goto("/#qos");
    await expect(page.locator("#qos").getByText(label, { exact: true }).first()).toHaveText(label);
    if (label !== "QoS Active") await expect(page.locator("#qos")).not.toContainText("qdisc detected");
  });
}

for (const status of [200, 409, 422]) {
  test(`WG first-use setup uses authoritative false despite redaction (preview ${status})`, async ({ page }) => {
    const r = await router(page, { wgPreview: { status, server_key_configured: false } });
    r.config.wireguard.enabled = false;
    await page.goto("/#wireguard");
    await expect(page.getByRole("switch", { name: "Enable WireGuard", exact: true })).toBeDisabled();
    const setup = page.getByRole("button", { name: "Set up WireGuard", exact: true });
    await expect(setup).toHaveAccessibleDescription("The first device creates the keys and turns WireGuard on.");
    await setup.focus(); await setup.press("Enter");
    if (await page.evaluate(() => matchMedia("(pointer: fine)").matches)) await expect(page.getByLabel("Device name", { exact: true })).toBeFocused();
    else await expect(page.getByRole("dialog")).toBeFocused();
    await expect(page.getByRole("button", { name: "Generate and download", exact: true })).toBeDisabled();
    await expect(page.getByText(/No Dynamic DNS name is saved/)).toBeVisible();
    expect(r.writes).toEqual([]);
  });
}

test("WG first-use setup provisions through the existing backend flow and downloads the one-time configuration", async ({ page }) => {
  const r = await router(page, { wgPreview: { server_key_configured: false } });
  r.config.wireguard.enabled = false; r.config.cloudflare.domain = "router.example.test";
  await page.route("**/api/v1/wireguard/peers", async route => {
    expect(route.request().method()).toBe("POST");
    expect(route.request().postDataJSON()).toEqual({ name: "First device" });
    const peer = { id: "test-first-peer", name: "First device", public_key: "A".repeat(43) + "=", enabled: true, allowed_ips: ["10.8.0.2/32"] };
    Object.assign(r.config.wireguard, { enabled: true, private_key: "[REDACTED]", peers: [peer] });
    r.config.revision++; r.wgPreview.server_key_configured = true;
    await route.fulfill({ json: { peer, client_config: "TEST-ONLY-CONFIGURATION", qr_code_data: "", tx: { state: "Committed" } } });
  });
  await page.goto("/#wireguard");
  await page.getByRole("button", { name: "Set up WireGuard", exact: true }).click();
  await page.getByLabel("Device name", { exact: true }).fill("First device");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Generate and download", exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/\.conf$/);
  await expect(page.getByRole("dialog", { name: "Configuration for First device" })).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Enable WireGuard", exact: true })).toBeChecked();
  await expect(page.getByRole("button", { name: "Set up WireGuard", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Manage First device" }).click();
  await expect(page.getByRole("button", { name: "Delete device", exact: true })).toBeVisible();
  expect(r.writes.filter(w => w.path === "/api/v1/config" || w.path.endsWith("/config/preview"))).toEqual([]);
});

test("WG configured server enables with a redacted key and retains preview cancellation", async ({ page }) => {
  const r = await router(page);
  Object.assign(r.config.wireguard, { enabled: false, private_key: "[REDACTED]" });
  await page.goto("/#wireguard");
  await expect(page.getByRole("button", { name: "Set up WireGuard", exact: true })).toHaveCount(0);
  await expect(page.getByRole("switch", { name: "Enable WireGuard", exact: true })).toHaveAccessibleDescription(/devices below keep their settings/);
  await onConfirm(page, () => false, { once: true });
  await page.getByRole("switch", { name: "Enable WireGuard", exact: true }).click();
  await expect.poll(() => r.writes.filter(w => w.path.endsWith("/config/preview")).length).toBe(1);
  await expect(page.getByRole("switch", { name: "Enable WireGuard", exact: true })).toBeEnabled();
  expect(r.writes.filter(w => w.path === "/api/v1/config")).toEqual([]);
  expect(r.config.wireguard.enabled).toBe(false);
  await onConfirm(page, () => true, { once: true });
  await page.getByRole("switch", { name: "Enable WireGuard", exact: true }).click();
  await expect(page.getByRole("switch", { name: "Enable WireGuard", exact: true })).toBeChecked();
  const applies = r.writes.filter(w => w.path === "/api/v1/config");
  expect(applies).toHaveLength(1);
  expect(applies[0].body.wireguard).toMatchObject({ enabled: true, private_key: "[REDACTED]" });
  await expect(page.getByText("[REDACTED]", { exact: true })).toHaveCount(0);
});

for (const status of [200, 503]) {
  test(`WG unknown setup status retains validated compatibility flow (preview ${status})`, async ({ page }) => {
    const r = await router(page, { wgPreview: { status, server_key_configured: undefined } });
    r.config.wireguard.enabled = false;
    await page.route("**/api/v1/config/preview", async route => {
      r.writes.push({ path: "/api/v1/config/preview", body: route.request().postDataJSON() });
      await route.fulfill({ status: 422, json: { error: "Server setup required" } });
    });
    await page.goto("/#wireguard");
    await expect.poll(r.previews).toBe(1);
    await expect(page.getByRole("switch", { name: "Enable WireGuard", exact: true })).not.toBeChecked();
    await expect(page.getByRole("button", { name: "Set up WireGuard", exact: true })).toHaveCount(0);
    const check = page.getByRole("switch", { name: "Enable WireGuard", exact: true });
    await expect(check).toHaveAccessibleDescription(/set-up status could not be read/);
    await check.click();
    await expect(page.getByRole("alert")).toContainText("Server setup required");
    expect(r.writes.filter(w => w.path === "/api/v1/config")).toEqual([]);
    expect(r.config.wireguard.enabled).toBe(false);
  });
}

test("WG enabled interface can still be disabled when the preview flag is unavailable", async ({ page }) => {
  const r = await router(page, { wgPreview: { status: 503, server_key_configured: undefined } });
  await acceptConfirms(page); await page.goto("/#wireguard");
  await page.getByRole("switch", { name: "Enable WireGuard", exact: true }).click();
  await expect.poll(() => r.config.wireguard.enabled).toBe(false);
  await expect(page.getByRole("switch", { name: "Enable WireGuard", exact: true })).toHaveAccessibleDescription(/set-up status could not be read/);
});

test("WG stale configured flag becomes unknown when preview refresh fails", async ({ page }) => {
  await page.clock.install(); const r = await router(page);
  r.config.wireguard.enabled = false; await page.goto("/#wireguard");
  await expect(page.getByRole("switch", { name: "Enable WireGuard", exact: true })).toHaveAccessibleDescription(/devices below keep their settings/);
  r.wgPreview.status = 503; r.wgPreview.server_key_configured = undefined;
  await page.clock.fastForward(16_000);
  await expect(page.getByRole("switch", { name: "Enable WireGuard", exact: true })).toHaveAccessibleDescription(/set-up status could not be read/);
  await expect(page.getByRole("switch", { name: "Enable WireGuard", exact: true })).not.toBeChecked();
  expect(r.writes).toEqual([]);
});
