import { expect, test } from "@playwright/test";
import type { RouterConfig } from "../src/api-types";
import { networkFixture } from "./fixtures/network";
import { CONFIG, GW_SETTINGS, GW_SUMMARY, HEALTH, SYSTEM } from "./fixtures/router";

// Run against a production build, one worker, the same browser and machine on
// both revisions. This measures input through DOM update, excluding paint.
test("search a large IP-sorted device list", async ({ page }, testInfo) => {
  const config = structuredClone(CONFIG) as RouterConfig;
  config.lan.cidr = "192.168.0.0/22";
  const leases = Array.from({ length: 512 }, (_, i) => {
    const n = (i * 137) % 512;
    return {
      hostname: `device-${n}`,
      ip_address: `192.168.${Math.floor(n / 250)}.${n % 250 + 2}`,
      mac: `02:00:00:00:0${n >> 8}:${(n % 256).toString(16).padStart(2, "0")}`,
      expires_at: 1_900_000_000,
    };
  });
  const responses: Record<string, unknown> = {
    "/api/v1/auth/session": { authenticated: true, csrf_token: "test" },
    "/api/v1/config": config, "/api/v1/system": SYSTEM, "/api/v1/health": HEALTH,
    "/api/v1/gateway/settings": GW_SETTINGS, "/api/v1/gateway/summary": GW_SUMMARY,
    "/api/v1/devices/pauses": { pauses: [] },
  };
  await page.route("**/api/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({ json: responses[path] ?? networkFixture(path, config, leases) ?? {} });
  });
  await page.goto("/#network");
  const footer = page.locator("#network-devices .hz-toolbar [role=status]");
  await expect(footer).toContainText("512 devices");
  await page.getByLabel("Sort devices").selectOption("ip");
  await expect(page.locator("#network-devices tbody tr").first()).toContainText("192.168.0.2");
  const search = page.getByLabel("Search devices");
  await search.fill("192.168.2.");
  await expect(footer).toHaveText(/^12 of 512 devices/);
  await expect(page.locator("#network-devices tbody tr")).toHaveCount(12);
  await search.clear();
  await expect(footer).toContainText("512 devices");
  if (!process.env.MEASURE_DEVICES) return;

  const timings = await search.evaluate(async (input: HTMLInputElement) => {
    const write = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    const samples: number[] = [];
    for (let run = 0; run < 25; run++) {
      const start = performance.now();
      for (const term of ["1", "19", "192", "192.", "192.1", "192.16", "192.168", "192.168.", "192.168.2.", ""]) {
        write.call(input, term);
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await Promise.resolve();
        const count = term === "192.168.2." ? 12 : 512;
        const expected = term ? `${count} of 512 devices` : "512 devices";
        if (!document.querySelector("#network-devices .hz-toolbar [role=status]")?.textContent?.startsWith(expected)) {
          throw new Error("Search did not commit before measurement");
        }
      }
      if (run >= 5) samples.push(performance.now() - start);
    }
    return samples.sort((a, b) => a - b);
  });
  const median = (timings[9] + timings[10]) / 2;
  console.log(`${testInfo.project.name} 512 devices, 10 inputs, median ${median.toFixed(2)} ms`);
});
