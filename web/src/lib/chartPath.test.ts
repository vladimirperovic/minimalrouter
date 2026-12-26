import { describe, expect, it } from "vitest";
import { axisFor, monotonePath, niceCeiling } from "./chartPath";

const numbers = (path: string) => [...path.matchAll(/-?\d+(?:\.\d+)?/g)].map(match => Number(match[0]));

describe("chart axis", () => {
  it("rounds up to 1, 2 or 5 times a power of ten", () => {
    expect([0.03, 0.9, 1, 1.2, 3, 7, 10, 17.3, 480].map(niceCeiling)).toEqual([0.05, 1, 1, 2, 5, 10, 10, 20, 500]);
    expect([0, -4, NaN, Infinity].map(niceCeiling)).toEqual([1, 1, 1, 1]);
  });

  it("always keeps the peak inside the plot", () => {
    for (const peak of [0, 0.004, 0.7, 6.3, 18.4, 48, 99, 101, 942.6]) {
      const { ceiling, ticks } = axisFor(peak);
      expect(ceiling).toBeGreaterThanOrEqual(peak);
      expect(ticks.at(-1)).toBeCloseTo(ceiling);
      expect(ticks.length).toBeLessThanOrEqual(3);
    }
  });
});

describe("monotone curve", () => {
  it("handles empty and single samples", () => {
    expect(monotonePath([])).toBe("");
    expect(monotonePath([{ x: 4, y: 9 }])).toBe("M4,9");
  });

  it("never leaves the range of the two samples it joins", () => {
    const values = [40, 41, 90, 12, 12, 60, 0, 0, 33];
    const points = values.map((y, i) => ({ x: i * 10, y }));
    const segments = monotonePath(points).split(" C").slice(1);
    expect(segments).toHaveLength(values.length - 1);
    segments.forEach((segment, i) => {
      const [, first, , second, , end] = numbers(segment);
      const low = Math.min(values[i], values[i + 1]) - 0.05, high = Math.max(values[i], values[i + 1]) + 0.05;
      for (const y of [first, second, end]) {
        expect(y).toBeGreaterThanOrEqual(low);
        expect(y).toBeLessThanOrEqual(high);
      }
    });
  });
});
