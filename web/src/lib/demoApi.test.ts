import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("VITE_DEMO_MODE", "true");
  vi.stubGlobal("window", { location: { origin: "https://router.test" } });
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it("advances demo WAN counters only for graph samples and omits the full inventory", async () => {
  const { demoApiFetch } = await import("./demoApi");
  const read = async (path: string) => (await demoApiFetch(path)).json();
  const first = await read("/api/v1/system?view=bandwidth");
  expect(first).toEqual({ runtime: { available: true, counter_interface: "ppp0", sampled_at_ms: 5000, rx_bytes: expect.any(Number), tx_bytes: expect.any(Number) } });
  expect((await demoApiFetch("/api/v1/system?view=invalid")).status).toBe(400);
  await read("/api/v1/network/devices");
  const full = await read("/api/v1/system");
  expect(full.runtime.dhcp_leases.length).toBeGreaterThan(0);
  expect(full.runtime.rx_bytes).toBe(first.runtime.rx_bytes);
  expect((await read("/api/v1/system?view=bandwidth")).runtime.rx_bytes).toBeGreaterThan(first.runtime.rx_bytes);
});

it("shows the appliance candidate version with a demo suffix", async () => {
  const { demoApiFetch } = await import("./demoApi");
  const expected = readFileSync(new URL("../../../VERSION", import.meta.url), "utf8").trim();
  const status = await (await demoApiFetch("/api/v1/system")).json();
  expect(expected).not.toBe("");
  expect(status.version).toBe(`v${expected}-demo`);
});

it("reports configured update trust consistently in system status and health", async () => {
  const { demoApiFetch } = await import("./demoApi");
  const status = await (await demoApiFetch("/api/v1/system")).json();
  const health = await (await demoApiFetch("/api/v1/health")).json();
  expect(status.update_trust_configured).toBe(true);
  expect(health.checks).toContainEqual(expect.objectContaining({
    id: "updates",
    state: "healthy",
    summary: "Firmware verification trust anchor is configured",
  }));
  expect(health.checks.filter((check: { state: string }) => check.state !== "healthy"))
    .toMatchObject([{ id: "backup" }]);
  expect(health.headline).toBe(`1 of ${health.checks.length} checks needs attention.`);
});

it("masks demo service secrets and previews each free peer IP with the saved endpoint", async () => {
  const { demoApiFetch } = await import("./demoApi");
  const path = "/api/v1/config";
  const config = await (await demoApiFetch(path)).json();
  config.cloudflare.domain = "demo.example.test";
  config.cloudflare.api_token = config.wifi.passphrase = config.squid_proxy.password = config.wg_client.private_key = "demo-only-input";
  await demoApiFetch(path, { method: "PUT", body: JSON.stringify(config) });
  expect(await (await demoApiFetch(path)).text()).not.toContain("demo-only-input");
  for (const host of [5, 6]) {
    const ip = "10.8.0." + host;
    const preview = await (await demoApiFetch("/api/v1/wireguard/provisioning-preview")).json();
    expect(preview).toMatchObject({ client_ip: ip, server_endpoint: "demo.example.test:51820" });
    const result = await (await demoApiFetch("/api/v1/wireguard/peers", { method: "POST", body: JSON.stringify({ name: "Demo " + host }) })).json();
    expect(result.peer.allowed_ips).toEqual([ip + "/32"]);
    expect(result.client_config).toContain(ip + "/32");
  }
});

it("keeps gateway monitoring changes across demo refreshes", async () => {
  const { demoApiFetch } = await import("./demoApi");
  const settings = { enabled: false, targets: ["1.1.1.1", "8.8.8.8"], interval_seconds: 60 };
  const path = "/api/v1/gateway/settings";
  await demoApiFetch(path, { method: "PUT", body: JSON.stringify(settings) });
  expect(await (await demoApiFetch(path)).json()).toEqual(settings);
  expect((await demoApiFetch("/api/v1/gateway/probe", { method: "POST" })).status).toBe(409);
});

it("uses consistent addresses and monthly totals across the demo", async () => {
  const { demoApiFetch } = await import("./demoApi");
  const inventory = await (await demoApiFetch("/api/v1/network/devices")).json();
  const accounting = await (await demoApiFetch("/api/v1/accounting")).json();
  const today = await (await demoApiFetch("/api/v1/accounting/insights?period=today")).json();
  for (const device of accounting.months[0].devices) {
    const seenBefore = accounting.months[1].devices.some((entry: { address: string }) => entry.address === device.address);
    expect(inventory.activity.devices).toContainEqual(expect.objectContaining({ address: device.address, month_bytes: device.total_bytes, new_this_month: !seenBefore }));
    expect(today.devices).toContainEqual(expect.objectContaining({ address: device.address, hostname: device.hostname }));
  }
});

it("omits traffic history when accounting is disabled in the demo", async () => {
  const { demoApiFetch } = await import("./demoApi");
  const body = JSON.stringify({ accounting: { enabled: false, retention_months: 13 } });
  await demoApiFetch("/api/v1/config", { method: "PUT", body });
  expect(await (await demoApiFetch("/api/v1/accounting")).json()).toMatchObject({ enabled: false, months: [] });
  expect(await (await demoApiFetch("/api/v1/accounting/insights")).json()).toMatchObject({ enabled: false, devices: [], points: [], total_bytes: 0 });
  expect(await (await demoApiFetch("/api/v1/network/devices")).json()).toMatchObject({ activity: { enabled: false, devices: [] } });
});

it("keeps traffic on rollback and cannot resurrect it after confirmation", async () => {
  const { demoApiFetch } = await import("./demoApi");
  const read = async (path: string) => (await demoApiFetch("/api/v1/" + path)).json();
  for (const decision of ["rollback", "confirm"]) {
    const config = await read("config");
    config.accounting.enabled = false;
    config.system.management_access = "wireguard_only";
    const trial = await (await demoApiFetch("/api/v1/config", { method: "PUT", body: JSON.stringify(config) })).json();
    expect(trial.state).toBe("AwaitingConfirmation");
    expect((await read("accounting")).months.length).toBeGreaterThan(0);
    await demoApiFetch(`/api/v1/transactions/${trial.id}/${decision}`, { method: "POST" });
  }
  await demoApiFetch("/api/v1/config", { method: "PUT", body: JSON.stringify({ accounting: { enabled: true, retention_months: 13 } }) });
  expect(await read("accounting")).toMatchObject({ enabled: true, months: [] });
  expect(await read("accounting/insights")).toMatchObject({ enabled: true, devices: [], points: [], total_bytes: 0 });
  expect(await read("network/devices")).toMatchObject({ activity: { enabled: true, devices: [] } });
});
