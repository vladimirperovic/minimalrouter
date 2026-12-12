import { useEffect } from "react";

/** Return a delay in milliseconds to override the next interval. Zero waits for
 * activation or refresh. Tasks should check the signal before publishing data. */
export function useVisiblePolling(task: (signal: AbortSignal) => Promise<void | number>, interval: number, enabled = true, refreshKey?: string) {
  useEffect(() => {
    if (!enabled) return;
    let timer = 0;
    let stopped = false;
    let controller: AbortController | null = null;
    const poll = async () => {
      if (stopped || document.hidden) return;
      const current = new AbortController();
      controller = current;
      let delay = interval;
      try {
        const next = await task(current.signal);
        if (typeof next === "number") delay = next;
      }
      catch { /* The caller owns its visible error state. */ }
      finally {
        if (delay > 0 && !stopped && !current.signal.aborted && !document.hidden) timer = window.setTimeout(() => void poll(), delay);
      }
    };
    const visibility = () => {
      window.clearTimeout(timer);
      controller?.abort();
      if (!document.hidden) void poll();
    };
    document.addEventListener("visibilitychange", visibility);
    void poll();
    return () => { stopped = true; window.clearTimeout(timer); controller?.abort(); document.removeEventListener("visibilitychange", visibility); };
  }, [task, interval, enabled, refreshKey]);
}
