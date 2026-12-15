import { useCallback, useRef, useState } from "react";
import type { SystemStatus } from "../api-types";
import { apiFetch } from "./api";
import { useVisiblePolling } from "./useVisiblePolling";

type Rate = { rx: number; tx: number };
type Sample = { rx: number; tx: number; time: number; source?: string; serverClock: boolean };

export function useBandwidth() {
  const previous = useRef<Sample | null>(null);
  const [samples, setSamples] = useState<Rate[]>([]);
  const [unavailable, setUnavailable] = useState(false);

  const sample = useCallback(async (signal: AbortSignal) => {
    // A hidden tab starts a new baseline when it becomes visible again.
    signal.addEventListener("abort", () => { previous.current = null; }, { once: true });
    try {
      const response = await apiFetch("/api/v1/system?view=bandwidth", { signal, cache: "no-store" });
      if (!response.ok) throw new Error("Bandwidth unavailable");
      const data = (await response.json() as SystemStatus).runtime;
      if (signal.aborted) return;
      const rx = data?.rx_bytes;
      const tx = data?.tx_bytes;
      if (data?.available !== true || typeof rx !== "number" || typeof tx !== "number"
        || !Number.isFinite(rx) || !Number.isFinite(tx) || rx < 0 || tx < 0) throw new Error("Missing counters");
      // Older appliances return full status without a sampling timestamp.
      const serverClock = data.sampled_at_ms !== undefined;
      const time = data.sampled_at_ms ?? performance.now();
      if (!Number.isFinite(time) || time < 0) throw new Error("Invalid sample time");
      const source = data.counter_interface;
      const last = previous.current;
      if (last && serverClock === last.serverClock && time > last.time &&
          source === last.source && rx >= last.rx && tx >= last.tx) {
        const seconds = (time - last.time) / 1000;
        const toMbps = 8 / (1_000_000 * seconds);
        const rate = { rx: (rx - last.rx) * toMbps, tx: (tx - last.tx) * toMbps };
        setSamples(history => [...history, rate].slice(-13));
      } else {
        setSamples([]);
      }
      previous.current = { rx, tx, time, source, serverClock };
      setUnavailable(false);
    } catch {
      if (signal.aborted) return;
      previous.current = null;
      setSamples([]);
      setUnavailable(true);
    }
  }, []);
  useVisiblePolling(sample, 5000);
  return { samples, unavailable };
}
