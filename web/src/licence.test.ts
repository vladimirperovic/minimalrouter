import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("shows the licence the project is published under", () => {
  expect(readFileSync(new URL("./LICENSE.txt", import.meta.url), "utf8")).toBe(readFileSync(new URL("../../LICENSE", import.meta.url), "utf8"));
});
