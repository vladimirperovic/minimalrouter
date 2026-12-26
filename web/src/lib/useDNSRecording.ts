import { useCallback, useState } from "react";
import { apiFetch, responseError } from "./api";
import { useVisiblePolling } from "./useVisiblePolling";

export type DNSRecording = { available: boolean; enabled: boolean; retention_days: number };

const SETTINGS = "/api/v1/dns-activity/settings", UNREADABLE = "The recording settings are unavailable.";

async function read(response: Response, failure: string): Promise<DNSRecording> {
  if (!response.ok) throw new Error(await responseError(response, failure));
  const body = await response.json() as DNSRecording | null;
  if (typeof body?.available !== "boolean" || typeof body.enabled !== "boolean" || !Number.isInteger(body.retention_days)) throw new Error(failure);
  return body;
}

/** Whether lookups are recorded, and for how many days. After a failed read the last answer stays, but nothing may be changed on top of it. */
export function useDNSRecording() {
  const [settings, setSettings] = useState<DNSRecording | null>(null);
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const body = await read(await apiFetch(SETTINGS, { signal }), UNREADABLE);
      if (!signal.aborted) { setSettings(body); setError(""); }
    } catch (e) { if (!signal.aborted) setError(e instanceof Error ? e.message : UNREADABLE); }
  }, []);
  useVisiblePolling(load, 60_000, !working);

  async function run(task: () => Promise<void>) {
    setWorking(true);
    try { await task(); } finally { setWorking(false); }
  }
  const save = (enabled: boolean, retention_days: number) => run(async () => {
    const saved = await read(await apiFetch(SETTINGS, { method: "PUT", body: JSON.stringify({ enabled, retention_days }) }), "The recording settings could not be saved.");
    if (!saved.available || saved.enabled !== enabled || saved.retention_days !== retention_days) throw new Error("The router did not confirm these recording settings.");
    setSettings(saved);
    setError("");
  });
  const erase = () => run(async () => {
    const response = await apiFetch("/api/v1/dns-activity/clear", { method: "POST" });
    if (!response.ok) throw new Error(await responseError(response, "The history could not be deleted."));
  });
  return { settings, error, working, save, erase };
}
