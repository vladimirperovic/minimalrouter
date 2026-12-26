import { useLayoutEffect, useRef, useState } from "react";
import type { Box } from "./landscape";

/** `margin` is where the words begin. */
export type Frame = { width: number; height: number; base: number; margin: number; boxes: Box[] };

/** Sizes the drawing from the real layout: the waterline sits on top of [data-water], everything drawn avoids [data-avoid]. */
export function useFrame<Host extends HTMLElement>() {
  const host = useRef<Host>(null);
  const [frame, setFrame] = useState<Frame>({ width: 1440, height: 700, base: 500, margin: 48, boxes: [] });
  useLayoutEffect(() => {
    const scene = host.current;
    if (!scene) return;
    const measure = () => {
      const origin = scene.getBoundingClientRect();
      const sea = scene.querySelector<HTMLElement>("[data-water]"), water = sea?.getBoundingClientRect();
      const next: Frame = {
        width: Math.round(origin.width), height: Math.round(origin.height),
        base: Math.round(water ? water.top - origin.top : origin.height),
        margin: sea ? Math.round(parseFloat(getComputedStyle(sea).paddingLeft)) : 0,
        boxes: [...scene.querySelectorAll<HTMLElement>("[data-avoid]")].map(part => {
          const box = part.getBoundingClientRect();
          return { left: Math.round(box.left - origin.left), right: Math.round(box.right - origin.left), bottom: Math.round(box.bottom - origin.top) };
        }).filter(box => box.right > box.left),
      };
      setFrame(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(scene);
    scene.querySelectorAll<HTMLElement>("[data-avoid], [data-water]").forEach(part => observer.observe(part));
    measure();
    // The web font arrives later and moves the text without resizing its box.
    void document.fonts?.ready.then(measure);
    return () => observer.disconnect();
  }, []);
  return [host, frame] as const;
}
