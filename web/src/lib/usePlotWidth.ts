import { useEffect, useRef, useState } from "react";

/** Measured width of a chart box, so its SVG can use real pixels and keep text undistorted. */
export function usePlotWidth<Box extends HTMLElement>(initial = 960) {
  const box = useRef<Box>(null);
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    if (!box.current) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry.contentRect.width))));
    observer.observe(box.current);
    return () => observer.disconnect();
  }, []);
  return [box, width] as const;
}
