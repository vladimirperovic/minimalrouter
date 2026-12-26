import { useCallback, useState } from "react";
import { apiFetch } from "./api";
import { startRows, type Boot } from "./logs";
import { useVisiblePolling } from "./useVisiblePolling";

export type BootServices = { pppoeEnabled: boolean; wireGuardEnabled: boolean };

/** How long each service took during the latest start, as recorded by the router. */
export function useBootActivity({ pppoeEnabled, wireGuardEnabled }: BootServices) {
  const [boot, setBoot] = useState<Boot | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/startup/boots", { signal });
      if (!response.ok) throw new Error(`startup timeline unavailable (${response.status})`);
      const body = await response.json() as { boots?: Boot[] };
      if (signal.aborted) return;
      const latest = Array.isArray(body.boots) ? body.boots[0] ?? null : null;
      setBoot(latest);
      setUnavailable(false);
      if (latest) return latest.completed ? 0 : 3000;
    } catch {
      if (!signal.aborted) setUnavailable(true);
    }
  }, []);
  useVisiblePolling(load, 30_000);

  // Records of older versions do not say what was expected. The settings do.
  const expected = boot?.expected ?? ["management", ...(pppoeEnabled ? ["pppoe"] : []), "dns", "internet", ...(wireGuardEnabled ? ["wireguard"] : [])];
  return { rows: boot ? startRows(boot, expected) : [], live: Boolean(boot && !boot.completed), unavailable };
}
