import type { ReactNode } from "react";
import { Logo } from "./Logo";
import { Landscape } from "./Scene";
import type { Tone } from "./ui";
import { useFrame } from "./useFrame";

/** Sign-in and first set-up: calm water, nothing measured, one task. */
export function Entry({ tone = "good", wide, children }: { tone?: Tone; wide?: boolean; children: ReactNode }) {
  const [host, frame] = useFrame<HTMLElement>();
  return <main ref={host} className={`hz-scene hz-entry is-${tone} ${wide ? "is-wide" : ""}`}>
    <Landscape frame={{ ...frame, base: Math.round(frame.height * .66), boxes: [] }} ridge={0} radius={frame.width < 760 ? 38 : 56} at={frame.width < 760 ? .8 : .78} />
    <p className="hz-brand"><Logo /></p>
    <div className="hz-entry-panel">{children}</div>
  </main>;
}
