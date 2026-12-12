import { useEffect, useRef, useState } from "react";
import { apiFetch, responseError } from "./api";

const STORAGE_KEY = "minimalrouter:wan-speed-estimate";
export type Measurement = { download_mbps: number; upload_mbps: number; measured_at?: number };

function validMeasurement(value: unknown): value is Measurement {
  if (!value || typeof value !== "object") return false;
  const sample = value as Measurement;
  return typeof sample.download_mbps === "number" && Number.isFinite(sample.download_mbps) && sample.download_mbps > 0
    && typeof sample.upload_mbps === "number" && Number.isFinite(sample.upload_mbps) && sample.upload_mbps > 0;
}

export function readMeasurement(): Measurement | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    return validMeasurement(value) ? value : null;
  } catch { return null; }
}

export type SpeedTestResult = Measurement & { suggested_download_mbps: number; suggested_upload_mbps: number };

export function validSuggestions(sample: Measurement): sample is SpeedTestResult {
  const result = sample as SpeedTestResult;
  return [result.suggested_download_mbps, result.suggested_upload_mbps].every(limit =>
    Number.isSafeInteger(limit) && limit >= 1 && limit <= 100_000);
}

export function useSpeedTest() {
  const [measurement, setMeasurement] = useState<Measurement | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const measure = async () => {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setRunning(true);
    setError("");
    try {
      const response = await apiFetch("/api/v1/qos/speedtest", { method: "POST", signal: request.signal });
      if (!response.ok) throw new Error(await responseError(response, "Speed test unavailable. Try again."));
      const body: unknown = await response.json().catch(() => null);
      if (!validMeasurement(body)) throw new Error("No valid speed measurement returned. Try again.");
      if (request.signal.aborted) return;
      const result = { download_mbps: body.download_mbps, upload_mbps: body.upload_mbps, measured_at: Date.now() };
      setMeasurement({ ...body, measured_at: result.measured_at });
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(result));
        window.dispatchEvent(new Event(STORAGE_KEY));
      } catch { /* A measurement remains usable when storage is blocked. */ }
    } catch (failure) {
      if (!request.signal.aborted) setError(failure instanceof Error ? failure.message : "Speed test unavailable. Try again.");
    } finally {
      if (!request.signal.aborted) { controller.current = null; setRunning(false); }
    }
  };

  return { measurement, running, error, measure };
}
