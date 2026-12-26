import { useCallback, useState } from "react";
import type { ApplianceHealth, ApplianceHealthCheck, ApplianceHealthState } from "../api-types";
import { clock, words } from "../horizon/format";
import { Fold, Section, State, type Tone } from "../horizon/ui";
import { apiFetch } from "../lib/api";
import { useVisiblePolling } from "../lib/useVisiblePolling";
import HealthCheckLink from "./HealthCheckLink";

// The single place that answers "does the router need attention?". It only
// ever reports what /api/v1/health measured, never what is configured.

const LABEL: Record<ApplianceHealthState, string> = {
  healthy: "All systems normal", warning: "Needs attention", degraded: "Degraded", recovery_required: "Recovery required", unknown: "Status unknown",
};
const TONE: Record<ApplianceHealthState, Tone> = { healthy: "good", warning: "warning", degraded: "warning", recovery_required: "bad", unknown: "neutral" };

// Severity order matches the health checks in rust/crates/mr-api/src/health.rs: unknown is never folded into healthy.
const RANK: Record<ApplianceHealthState, number> = { recovery_required: 4, degraded: 3, warning: 2, unknown: 1, healthy: 0 };

export function useApplianceHealth(pollMs = 30000) {
  const [health, setHealth] = useState<ApplianceHealth | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/health", { signal });
      if (!response.ok) throw new Error(`Health unavailable (${response.status})`);
      const payload = (await response.json()) as Partial<ApplianceHealth> | null;
      if (signal?.aborted) return;
      // A 200 carrying a body we cannot read is still an unmeasured router. Without
      // this guard a truncated or older-firmware payload reaches the render as
      // health.checks === undefined, which throws and blanks the whole dashboard.
      if (!payload || typeof payload.state !== "string" || !Array.isArray(payload.checks)) {
        throw new Error("Health response is missing measured checks");
      }
      setHealth(payload as ApplianceHealth);
      setUnavailable(false);
    } catch (error) {
      if (signal?.aborted || (error as Error).name === "AbortError") return;
      // Missing data is shown as unavailable, never simulated as healthy.
      setHealth(null);
      setUnavailable(true);
    }
  }, []);

  useVisiblePolling(load, pollMs);

  return { health, unavailable, reload: load };
}

function Checks({ checks, onOpenUpdates }: { checks: ApplianceHealthCheck[]; onOpenUpdates?: () => void }) {
  return <ul className="hz-checks">{checks.map(check => <li key={check.id}>
    <State tone={TONE[check.state]}>{check.state === "healthy" ? "OK" : words(check.state)}</State>
    <div><strong>{check.state === "healthy" ? check.label : <HealthCheckLink id={check.id} label={check.label} onOpenUpdates={onOpenUpdates}>{check.label}</HealthCheckLink>}</strong><p>{check.summary}</p></div>
  </li>)}</ul>;
}

/** Whatever needs follow-up first; the passing checks stay folded. */
export function HealthChecks({ health, unavailable, onOpenUpdates }: { health: ApplianceHealth | null; unavailable: boolean; onOpenUpdates?: () => void }) {
  if (unavailable || !health) return <Section icon="heart" span={6} title="Health checks" className="hz-health" lead={unavailable ? "The router did not answer. This is not a healthy result: its state could not be measured." : "Reading the measured checks."}
    action={<a href="#logs">Open Logs</a>}><p className="hz-empty">{unavailable ? "Appliance health unavailable" : "Checking"}</p></Section>;

  const attention = health.checks.filter(check => check.state !== "healthy").sort((a, b) => RANK[b.state] - RANK[a.state]);
  const passing = health.checks.filter(check => check.state === "healthy");
  const generated = Date.parse(health.generated_at);
  const checked = Number.isFinite(generated) ? `Checked at ${clock(generated)}.` : "The time of the check is unknown.";
  return <Section icon="heart" span={6} title="Health checks" className="hz-health"
    lead={attention.length === 0 ? `${LABEL[health.state]}. ${health.headline} ${checked}` : `${attention.length} of ${health.checks.length} need attention. ${checked}`}>
    {attention.length > 0 && <Checks checks={attention} onOpenUpdates={onOpenUpdates} />}
    {passing.length > 0 && <Fold summary={attention.length > 0 ? `${passing.length} ${passing.length === 1 ? "check passes" : "checks pass"}` : `All ${passing.length} checks pass`}><Checks checks={passing} /></Fold>}
    {health.checks.length === 0 && <p className="hz-empty">The router reported no checks.</p>}
  </Section>;
}
