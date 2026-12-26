import { useEffect, useRef, useState, type ReactNode } from "react";

/** How eagerly a mark follows: it has covered 95 percent of the way after about a fifth of a second. */
const PULL = 24;

/**
 * Numbers that travel to their targets and settle softly instead of jumping.
 * A new target on the way keeps the speed, so a moving pointer is followed in one motion.
 */
export function useGlide<K extends string>(target: Record<K, number>, precision = .001): Record<K, number> {
  const [shown, setShown] = useState(target);
  const at = useRef(target), speed = useRef<Partial<Record<K, number>>>({}), goal = useRef(target);
  goal.current = target;
  const keys = Object.keys(target) as K[], signature = keys.map(key => target[key]).join();
  useEffect(() => {
    if (keys.every(key => at.current[key] === goal.current[key])) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      at.current = goal.current;
      setShown(goal.current);
      return;
    }
    let frame = 0, before = performance.now();
    const step = (now: number) => {
      // A tab that was asleep must not fling the mark across the picture.
      const time = Math.min(.04, Math.max(0, (now - before) / 1000)), decay = Math.exp(-PULL * time);
      before = now;
      let settled = true;
      const next = { ...goal.current };
      for (const key of keys) {
        // The exact solution of a spring without overshoot, so the frame rate does not change the motion.
        const gap = at.current[key] - goal.current[key], push = ((speed.current[key] ?? 0) + PULL * gap) * time;
        const value = goal.current[key] + (gap + push) * decay, pace = ((speed.current[key] ?? 0) - PULL * push) * decay;
        if (Math.abs(value - goal.current[key]) < precision && Math.abs(pace) < precision * PULL) speed.current[key] = 0;
        else { next[key] = value; speed.current[key] = pace; settled = false; }
      }
      at.current = next;
      setShown(next);
      if (!settled) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [signature, precision]);
  return shown;
}

/** Draws its content on the way to `to`. Only the content is drawn again for every step of the motion, not the chart around it. */
export function Glide<K extends string>({ to, children }: { to: Record<K, number>; children: (at: Record<K, number>) => ReactNode }) {
  return children(useGlide(to, .05));
}
