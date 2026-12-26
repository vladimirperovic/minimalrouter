import { useCallback, useState } from "react";
import { apiFetch } from "./api";
import type { NetworkInterface } from "./network";
import { useVisiblePolling } from "./useVisiblePolling";

const valid = (item: unknown): item is NetworkInterface => !!item && typeof item === "object"
  && typeof (item as NetworkInterface).name === "string" && typeof (item as NetworkInterface).up === "boolean";

/** The network ports this router really has. An empty list means they could not be read. */
export function useInterfaces() {
  const [interfaces, setInterfaces] = useState<NetworkInterface[]>([]);
  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const response = await apiFetch("/api/v1/system/interfaces", { signal });
      const body = response.ok ? await response.json() as { interfaces?: unknown } : null;
      if (!signal.aborted) setInterfaces(Array.isArray(body?.interfaces) ? body.interfaces.filter(valid) : []);
    } catch { if (!signal.aborted) setInterfaces([]); }
  }, []);
  useVisiblePolling(load, 30_000);
  return interfaces;
}
