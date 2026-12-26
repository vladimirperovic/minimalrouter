import type { ApplianceHealth, GatewaySummary, RouterConfig, SystemStatus } from "../api-types";

export type OverviewTone = "good" | "warning" | "bad" | "unknown";

type Readings = {
  config: Pick<RouterConfig, "firewall">;
  system: Pick<SystemStatus, "recovery_required" | "recovery_reason">;
  runtime: NonNullable<SystemStatus["runtime"]>;
  gatewaySummary: GatewaySummary | null;
  health: ApplianceHealth | null;
  healthUnavailable: boolean;
};

/**
 * The one sentence the Overview opens with. Only measured, healthy readings may
 * say that everything is in order; anything unread is named as unread.
 */
export function overviewStatus({ config, system, runtime, gatewaySummary, health, healthUnavailable }: Readings) {
  const gateway = gatewaySummary?.available ? gatewaySummary : null;
  const connectionKnown = gateway !== null || (runtime.available === true && typeof runtime.wan_connected === "boolean");
  const connected = gateway ? gateway.link.connected : runtime.available === true && runtime.wan_connected === true;
  const measured = healthUnavailable ? null : health;
  const answer = (tone: OverviewTone, title: string, detail: string) => ({ tone, title, detail, connected, connectionKnown });

  if (system.recovery_required || measured?.state === "recovery_required") {
    return answer("bad", "Recovery required", system.recovery_reason || "The saved configuration is not fully applied. Open Recovery to reconcile it.");
  }
  if (!connectionKnown) return answer("unknown", "Checking the connection", "The router has not reported a WAN reading yet.");
  if (!connected) return answer("bad", "Offline", "The router has no Internet connection. Check the provider line and the WAN settings.");

  if (!measured || measured.state === "unknown" || !gateway || gateway.state === "unknown" || runtime.available === false) {
    return answer("warning", "Online", "Some checks could not be read, so this is not a full all-clear.");
  }
  const attention = measured.checks.filter(check => check.state !== "healthy").length;
  if (attention > 0) {
    return answer("warning", "Online", `The connection works. ${attention === 1 ? "One check needs" : `${attention} checks need`} attention.`);
  }
  if (!config.firewall.stateful_firewall) return answer("warning", "Online", "The connection works, but the firewall is off.");
  if (gateway.state !== "healthy") return answer("warning", "Online", `The connection works, but the gateway is ${gateway.state}.`);
  if (measured.state !== "healthy") return answer("warning", "Online", measured.headline || "The connection works, but the router reports a warning.");
  return answer("good", "Online", "The connection, the firewall and every health check are in order.");
}
