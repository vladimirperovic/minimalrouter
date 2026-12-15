import { useCallback, useRef, useState } from "react";
import { apiFetch, responseError } from "./api";
import type { Pause } from "./deviceInventory";
import { useVisiblePolling } from "./useVisiblePolling";

async function readPauses(response: Response): Promise<Pause[]> {
  if (!response.ok) throw new Error(await responseError(response, "Internet pause state unavailable"));
  const body = await response.json() as { pauses?: Pause[] };
  if (!Array.isArray(body?.pauses) || body.pauses.some(pause =>
    !pause || typeof pause.ip !== "string" || !pause.ip || !Number.isSafeInteger(pause.until_unix) || pause.until_unix < 0)) {
    throw new Error("Internet pause state unavailable");
  }
  return body.pauses;
}

// Each pause/resume returns the entire list, so only one writer can publish at
// a time. A read started before or during a write cannot undo that change.
export function useDevicePauses(refreshKey: string, enabled = true) {
  const [pauses, setPauses] = useState<Pause[]>([]);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const epoch = useRef(0);
  const writing = useRef(false);
  const poll = useCallback(async (signal: AbortSignal) => {
    if (writing.current) return;
    const generation = epoch.current;
    try {
      const next = await readPauses(await apiFetch("/api/v1/devices/pauses", { signal }));
      if (signal.aborted || generation !== epoch.current) return;
      setPauses(next);
      setAvailable(true);
    } catch {
      if (!signal.aborted && generation === epoch.current) setAvailable(false);
    }
  }, []);
  useVisiblePolling(poll, 30_000, enabled, refreshKey);

  const change = useCallback(async (ip: string, kind: "pause" | "resume", seconds = 0) => {
    if (writing.current || available !== true) throw new Error("Check the current pause state before making another change.");
    epoch.current++;
    writing.current = true;
    setBusy(true);
    try {
      const response = await apiFetch(`/api/v1/devices/${kind}`, {
        method: "POST", body: JSON.stringify({ ip, seconds }),
      });
      setPauses(await readPauses(response));
      setAvailable(true);
    } catch (error) {
      setAvailable(false);
      throw error;
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }, [available]);

  return { pauses, available, busy, change };
}
