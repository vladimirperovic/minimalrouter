import { bench, vi } from "vitest";
import { demoApiFetch } from "./demoApi";

// Both responses describe the same sample on the same synthetic router.
// Measure just the JSON decoding work for the graph, without network I/O.
vi.stubGlobal("window", { location: { origin: "https://router.test" } });
const sample = await (await demoApiFetch("/api/v1/system?view=bandwidth")).text();
const full = await (await demoApiFetch("/api/v1/system")).text();
vi.unstubAllGlobals();

const { rx_bytes, tx_bytes } = JSON.parse(sample).runtime;
for (const [label, body] of [["Full status", full], ["Bandwidth", sample]]) {
  const size = new TextEncoder().encode(body).length;
  bench(`${label} (${size} bytes)`, () => {
    const runtime = JSON.parse(body).runtime;
    if (runtime.rx_bytes !== rx_bytes || runtime.tx_bytes !== tx_bytes) throw new Error("WAN counters differ");
  });
}
