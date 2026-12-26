import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Rows that change places: dragged by a handle with a mouse or a finger, or
 * moved with the arrow keys while the handle has focus. Rows carry `data-row`,
 * handles get `handle(id)`. `onMove` receives the new place among these rows.
 */
export function useReorder(ids: string[], onMove: (id: string, to: number) => void) {
  const list = useRef<HTMLOListElement>(null);
  const [held, setHeld] = useState("");
  const drag = useRef<{ id: string; grab: number; y: number } | null>(null);
  const tops = useRef(new Map<string, number>());
  const refocus = useRef("");
  const latest = useRef({ ids, onMove });
  useEffect(() => { latest.current = { ids, onMove }; });

  const row = (id: string) => list.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`);
  /** Keeps the held row under the pointer. The others stay where the list puts them. */
  function follow() {
    const now = drag.current, item = now && row(now.id);
    if (!now || !item || !list.current) return 0;
    const natural = list.current.getBoundingClientRect().top + item.offsetTop;
    item.style.transform = `translateY(${now.y - now.grab - natural}px)`;
    return now.y - now.grab + item.offsetHeight / 2;
  }

  useLayoutEffect(() => {
    const before = tops.current, after = new Map<string, number>();
    for (const id of ids) {
      const item = row(id);
      if (!item) continue;
      after.set(id, item.offsetTop);
      const moved = (before.get(id) ?? item.offsetTop) - item.offsetTop;
      if (moved && drag.current?.id !== id && !calm()) item.animate([{ transform: `translateY(${moved}px)` }, { transform: "none" }], { duration: 180, easing: "cubic-bezier(.2,.7,.2,1)" });
    }
    tops.current = after;
    follow();
    if (refocus.current) { row(refocus.current)?.querySelector<HTMLElement>("[data-handle]")?.focus(); refocus.current = ""; }
  });

  useEffect(() => {
    if (!held) return;
    const move = (event: globalThis.PointerEvent) => {
      if (!drag.current || !list.current) return;
      drag.current.y = event.clientY;
      const middle = follow(), edge = list.current.getBoundingClientRect().top;
      const others = latest.current.ids.filter(id => id !== held);
      const to = others.filter(id => { const item = row(id); return item && edge + item.offsetTop + item.offsetHeight / 2 < middle; }).length;
      if (to !== latest.current.ids.indexOf(held)) latest.current.onMove(held, to);
      // A list that is taller than the window scrolls along.
      if (event.clientY < 120) window.scrollBy(0, -14); else if (event.clientY > window.innerHeight - 110) window.scrollBy(0, 14);
    };
    const drop = () => {
      const item = row(held), from = item?.style.transform;
      drag.current = null;
      if (item) {
        item.style.transform = "";
        if (from && !calm()) item.animate([{ transform: from }, { transform: "none" }], { duration: 160, easing: "ease-out" });
      }
      setHeld("");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", drop);
    window.addEventListener("pointercancel", drop);
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", drop); window.removeEventListener("pointercancel", drop); };
  }, [held]);

  const handle = (id: string) => ({
    "data-handle": "",
    onPointerDown(event: PointerEvent<HTMLElement>) {
      const item = row(id);
      if (event.button !== 0 || !item) return;
      event.preventDefault();
      event.currentTarget.focus();
      drag.current = { id, grab: event.clientY - item.getBoundingClientRect().top, y: event.clientY };
      setHeld(id);
    },
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
      if (!step) return;
      event.preventDefault();
      refocus.current = id;
      onMove(id, ids.indexOf(id) + step);
    },
  });
  return { list, held, handle };
}
