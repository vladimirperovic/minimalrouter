export type PlotPoint = { x: number; y: number };

/** Smallest 1, 2 or 5 × 10ⁿ at or above the value: the steps people read without thinking. */
export function niceCeiling(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(value));
  return ([1, 2, 5].find(step => step * magnitude >= value * (1 - 1e-9)) ?? 10) * magnitude;
}

/** A zero-based axis with about `count` round steps and a little air above the peak. */
export function axisFor(peak: number, count = 3): { ceiling: number; ticks: number[] } {
  const target = Math.max(0, Number.isFinite(peak) ? peak : 0) * 1.08;
  const step = niceCeiling(target / count);
  const steps = Math.max(1, Math.ceil(target / step - 1e-9));
  // Multiplying the step keeps 0.1 + 0.2 style rounding out of the labels.
  return { ceiling: step * steps, ticks: Array.from({ length: steps }, (_, i) => Number((step * (i + 1)).toPrecision(6))) };
}

/** Slope of the curve at every point, limited so that it never overshoots. */
function tangentsOf(points: PlotPoint[]): number[] {
  const widths = points.slice(1).map((point, i) => point.x - points[i].x);
  const slopes = widths.map((width, i) => width === 0 ? 0 : (points[i + 1].y - points[i].y) / width);
  return points.map((_, i) => {
    if (i === 0) return slopes[0] ?? 0;
    if (i === points.length - 1) return slopes[i - 1];
    const before = slopes[i - 1], after = slopes[i];
    if (before * after <= 0) return 0;
    const first = 2 * widths[i] + widths[i - 1], second = widths[i] + 2 * widths[i - 1];
    return (first + second) / (first / before + second / after);
  });
}

/**
 * Monotone cubic curve through every point. Unlike a plain spline it never
 * overshoots, so the smoothing cannot draw a peak or a dip nobody measured.
 */
export function monotonePath(points: PlotPoint[]): string {
  const format = (value: number) => String(Number(value.toFixed(1)));
  if (points.length === 0) return "";
  let path = `M${format(points[0].x)},${format(points[0].y)}`;
  const tangents = tangentsOf(points);
  for (let i = 0; i < points.length - 1; i += 1) {
    const { x, y } = points[i], next = points[i + 1], third = (next.x - x) / 3;
    path += ` C${format(x + third)},${format(y + tangents[i] * third)} ${format(next.x - third)},${format(next.y - tangents[i + 1] * third)} ${format(next.x)},${format(next.y)}`;
  }
  return path;
}

/** Reads the same curve at any `x`, so a mark can travel along the line that is drawn. Outside it holds the end value. */
export function monotoneReader(points: PlotPoint[]): (x: number) => number {
  const tangents = tangentsOf(points), last = points.length - 1;
  return x => {
    if (last < 0) return 0;
    if (x <= points[0].x) return points[0].y;
    if (x >= points[last].x) return points[last].y;
    let low = 0, high = last;
    while (high - low > 1) { const middle = (low + high) >> 1; if (points[middle].x <= x) low = middle; else high = middle; }
    const from = points[low], to = points[high], width = to.x - from.x, t = width > 0 ? (x - from.x) / width : 1, u = 1 - t;
    return u * u * (1 + 2 * t) * from.y + t * t * (3 - 2 * t) * to.y + width * t * u * (u * tangents[low] - t * tangents[high]);
  };
}
