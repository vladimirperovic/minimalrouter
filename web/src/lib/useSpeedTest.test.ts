import { afterEach, expect, it, vi } from "vitest";
import { readMeasurement, validSuggestions } from "./useSpeedTest";

afterEach(() => vi.unstubAllGlobals());

const measurement = { download_mbps: 100, upload_mbps: 20 };
const result = { ...measurement, suggested_download_mbps: 90, suggested_upload_mbps: 18 };

it("accepts only complete suggestions within the QoS form limits", () => {
  expect(validSuggestions(result)).toBe(true);
  expect(validSuggestions(measurement)).toBe(false);
  for (const limit of [0, -1, 100001, 1.5, NaN, Infinity, "5", undefined]) {
    const down = { ...result, suggested_download_mbps: limit };
    const up = { ...result, suggested_upload_mbps: limit };
    expect(validSuggestions(down)).toBe(false);
    expect(validSuggestions(up)).toBe(false);
  }
});

it("ignores malformed cached speeds and works when browser storage is blocked", () => {
  const getItem = vi.fn();
  vi.stubGlobal("localStorage", { getItem });
  for (const stored of ["{", "null", "{}", '{"download_mbps":"100","upload_mbps":20}', '{"download_mbps":100,"upload_mbps":0}']) {
    getItem.mockReturnValueOnce(stored);
    expect(readMeasurement()).toBeNull();
  }
  getItem.mockImplementationOnce(() => { throw new Error("Storage unavailable"); });
  expect(readMeasurement()).toBeNull();
  getItem.mockReturnValueOnce(JSON.stringify(measurement));
  expect(readMeasurement()).toEqual(measurement);
});
