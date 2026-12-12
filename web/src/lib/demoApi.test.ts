import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal("window", { location: { origin: "https://router.test" } });
});
afterEach(() => vi.unstubAllGlobals());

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

it("omits traffic history when accounting is disabled in the demo", async () => {
  const { demoApiFetch } = await import("./demoApi");
  const body = JSON.stringify({ accounting: { enabled: false, retention_months: 13 } });
  await demoApiFetch("/api/v1/config", { method: "PUT", body });
  expect(await (await demoApiFetch("/api/v1/accounting")).json()).toMatchObject({ enabled: false, months: [] });
  expect(await (await demoApiFetch("/api/v1/accounting/insights")).json()).toMatchObject({ enabled: false, devices: [], points: [], total_bytes: 0 });
  expect(await (await demoApiFetch("/api/v1/network/devices")).json()).toMatchObject({ activity: { enabled: false, devices: [] } });
});
