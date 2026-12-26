import { useCallback, useState } from "react";
import { apiFetch } from "./api";
import { useVisiblePolling } from "./useVisiblePolling";

type Resource<T> = { path: string; data: T | null; error: string; at: number };

/**
 * One polled answer of the router. An answer that does not have the expected shape counts as unavailable.
 * With `keep` the last answer stays until the one for a new path arrives, so the page does not jump. It then describes the old path.
 */
export function useResource<T>(path: string, valid: (value: unknown) => value is T, { refresh = "", enabled = true, interval = 30_000, keep = false, generation = 0 }: { refresh?: string; enabled?: boolean; interval?: number; keep?: boolean; generation?: number } = {}) {
  const [result, setResult] = useState<Resource<T>>({ path: "", data: null, error: "", at: Date.now() });
  // Invalidate immediately on deletion, including the interval before the next response.
  const [seen, setSeen] = useState(generation);
  if (seen !== generation || (!enabled && result.path)) {
    setSeen(generation);
    setResult({ path: "", data: null, error: "", at: Date.now() });
  }
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch(path, { signal });
      if (!response.ok) throw new Error("Data unavailable. Try checking again.");
      const body: unknown = await response.json();
      if (!valid(body)) throw new Error("Invalid response. Data unavailable.");
      if (!signal.aborted) setResult({ path, data: body, error: "", at: Date.now() });
    } catch (e) { if (!signal.aborted) setResult({ path, data: null, error: e instanceof Error ? e.message : "Data unavailable.", at: Date.now() }); }
  }, [path, valid]);
  useVisiblePolling(load, interval, enabled, `${generation}:${refresh}`);
  const loading = result.path !== path;
  return { ...(!loading || (keep && result.data) ? result : { path, data: null, error: "", at: Date.now() }), loading };
}
