import { describe, expect, it } from "vitest";
import { dayHours, discPosition, evenStretches, highest, localDay, ridges } from "./landscape";

const HOUR = 3_600_000;
const point = (start: number, rx = 450_000_000, seconds = 3600) => ({
  start: new Date(start).toISOString(), rx_bytes: rx, tx_bytes: rx / 10, samples: seconds ? 12 : 0, observed_seconds: seconds,
});

describe("dayHours", () => {
  const day: [number, number] = [Date.UTC(2026, 5, 10), Date.UTC(2026, 5, 11)];

  it("turns bytes into the average speed of the time that was watched", () => {
    const [hour] = dayHours([point(day[0])], day, day[1]);
    expect(hour.down).toBeCloseTo(1);
    expect(hour.up).toBeCloseTo(0.1);
    expect([hour.from, hour.to]).toEqual([0, 1 / 24]);
  });

  it("compares a part hour by speed, not by its smaller total", () => {
    const now = day[0] + 1.5 * HOUR;
    const hours = dayHours([point(day[0]), point(day[0] + HOUR, 225_000_000, 1800)], day, now);
    expect(hours[1].down).toBeCloseTo(hours[0].down!);
    expect(hours[1].to).toBeCloseTo(1.5 / 24);
  });

  it("keeps an unmeasured hour empty and leaves other days out", () => {
    const hours = dayHours([point(day[0] - HOUR), point(day[0], 0, 0), point(day[1])], day, day[1] + HOUR);
    expect(hours).toHaveLength(1);
    expect(hours[0].down).toBeNull();
  });

  it("reads an hour once when both answers contain it", () => {
    expect(dayHours([point(day[0]), point(day[0])], day, day[1])).toHaveLength(1);
  });
});

describe("localDay", () => {
  it("covers the moment it was asked about and joins the day before", () => {
    const now = Date.now(), [start, end] = localDay(now);
    expect(start).toBeLessThanOrEqual(now);
    expect(end).toBeGreaterThan(now);
    expect(localDay(now, -1)[1]).toBe(start);
  });
});

describe("ridges", () => {
  const shape = { width: 100, base: 50, height: 40, peak: 10 };

  it("stands on the waterline and never rises above the measured peak", () => {
    const [ridge] = ridges(evenStretches([0, 10, 5]), shape);
    const heights = [...ridge.line.matchAll(/,(-?[\d.]+)/g)].map(match => Number(match[1]));
    expect(Math.min(...heights)).toBe(10);
    expect(ridge.area.endsWith("L100.0,50 L0.0,50 Z")).toBe(true);
  });

  it("breaks at a missing reading instead of drawing a zero", () => {
    expect(ridges(evenStretches([3, null, 4]), shape)).toHaveLength(2);
    expect(ridges(evenStretches([null, null]), shape)).toHaveLength(0);
  });

  it("draws nothing without a peak to scale by", () => {
    expect(ridges(evenStretches([0, 0]), { ...shape, peak: 0 })).toEqual([]);
  });
});

describe("highest", () => {
  it("ignores gaps", () => {
    expect(highest(evenStretches([1, null, 7, 2]))?.value).toBe(7);
    expect(highest(evenStretches([null]))).toBeNull();
  });
});

describe("discPosition", () => {
  const sky = { width: 1000, base: 500, top: 80, radius: 40 };

  it("is highest at midday and low at both ends of the day", () => {
    const noon = discPosition({ ...sky, at: 0.5 }), night = discPosition({ ...sky, at: 0.98 });
    expect(noon.y).toBe(120);
    expect(night.y).toBeGreaterThan(400);
    expect(night.x).toBeLessThanOrEqual(960);
  });

  it("passes under text rather than behind it", () => {
    const { y } = discPosition({ ...sky, at: 0.35, boxes: [{ left: 40, right: 420, bottom: 290 }] });
    expect(y).toBe(344);
  });

  it("never sinks below the waterline", () => {
    expect(discPosition({ ...sky, at: 0.2, boxes: [{ left: 0, right: 1000, bottom: 900 }] }).y).toBeLessThan(500);
  });
});
