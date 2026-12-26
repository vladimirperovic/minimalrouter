import { describe, expect, it } from "vitest";
import type { ApplianceHealth, ApplianceHealthState, GatewaySummary } from "../api-types";
import { overviewStatus } from "./overviewStatus";

const gateway = (patch: Partial<GatewaySummary> = {}): GatewaySummary => ({
  available: true, enabled: true, state: "healthy", link: { connected: true, interface: "ppp0" },
  packet_loss_percent: 0, pppoe_uptime_seconds: 60, reconnects_1h: 0, reconnects_24h: 0, ...patch,
});
const health = (state: ApplianceHealthState, ...checks: ApplianceHealthState[]): ApplianceHealth => ({
  state, headline: "", generated_at: "2026-12-25T12:00:00Z",
  checks: checks.map((check, i) => ({ id: `c${i}`, label: `Check ${i}`, state: check, summary: "" })),
});
const read = (patch: Partial<Parameters<typeof overviewStatus>[0]> = {}) => overviewStatus({
  config: { firewall: { stateful_firewall: true } } as never, system: {}, runtime: { available: true, wan_connected: true },
  gatewaySummary: gateway(), health: health("healthy", "healthy"), healthUnavailable: false, ...patch,
});

describe("overview status", () => {
  it("reports an all-clear only when everything was measured and healthy", () => {
    expect(read()).toMatchObject({ tone: "good", title: "Online", connected: true });
    for (const patch of [
      { healthUnavailable: true }, { health: null }, { health: health("unknown") }, { gatewaySummary: null },
      { gatewaySummary: gateway({ state: "unknown" }) }, { runtime: { available: false } },
    ]) {
      const status = read(patch);
      expect(status.tone).not.toBe("good");
      expect(status.detail).not.toMatch(/in order/);
    }
  });

  it("counts the checks that need attention", () => {
    expect(read({ health: health("warning", "warning", "healthy") }).detail).toMatch(/One check needs attention/);
    expect(read({ health: health("degraded", "warning", "unknown") }).detail).toMatch(/2 checks need attention/);
  });

  it("does not hide a disabled firewall or a degraded gateway behind passing checks", () => {
    expect(read({ config: { firewall: { stateful_firewall: false } } as never })).toMatchObject({ tone: "warning", detail: expect.stringMatching(/firewall is off/) });
    expect(read({ gatewaySummary: gateway({ state: "flapping" }) })).toMatchObject({ tone: "warning", detail: expect.stringMatching(/flapping/) });
  });

  it("puts recovery first, then a lost connection, then an unread one", () => {
    const down = gateway({ link: { connected: false, interface: "ppp0" }, state: "offline" });
    expect(read({ system: { recovery_required: true, recovery_reason: "Reason" }, gatewaySummary: down })).toMatchObject({ tone: "bad", title: "Recovery required", detail: "Reason" });
    expect(read({ health: health("recovery_required") }).title).toBe("Recovery required");
    expect(read({ gatewaySummary: down })).toMatchObject({ tone: "bad", title: "Offline", connected: false });
    expect(read({ gatewaySummary: null, runtime: {} })).toMatchObject({ tone: "unknown", connectionKnown: false });
  });
});
