import { useLayoutEffect, useRef } from "react";
import { prefersReducedMotion } from "../ambient";
import { Frog } from "./icons";

/**
 * The waterline the frog crosses: calm water behind it, waves ahead, a lily pad on the far side. Decorative (the page
 * prints "n / total"). `done` counts finished cards, so the frog lands on the pad with the last one.
 */
export function FrogProgress({ done, total }: { done: number; total: number }) {
  const frog = useRef<HTMLSpanElement>(null);
  const ring = useRef<HTMLSpanElement>(null);
  const before = useRef(done);
  const at = total > 0 ? Math.min(1, done / total) * 100 : 0;

  // A hop per answer (backwards for an undo). When only the total grew the frog just drifts back.
  useLayoutEffect(() => {
    const dir = Math.sign(done - before.current);
    before.current = done;
    if (dir === 0 || prefersReducedMotion() || typeof frog.current?.animate !== "function") return;
    for (const el of [frog.current, ring.current]) for (const a of el?.getAnimations() ?? []) a.cancel();
    frog.current.animate(
      [
        { transform: "scale(1.14, 0.78)", easing: "cubic-bezier(.2,.7,.4,1)" },
        { transform: `translateY(-13px) rotate(${dir * 10}deg) scale(0.92, 1.1)`, offset: 0.45, easing: "cubic-bezier(.6,0,.9,.5)" },
        { transform: "scale(1.16, 0.8)", offset: 0.82 },
        { transform: "none" },
      ],
      { duration: 460 },
    );
    ring.current?.animate(
      [
        { transform: "scale(0.3)", opacity: 0.9 },
        { transform: "scale(1.9)", opacity: 0 },
      ],
      { duration: 620, delay: 360, easing: "ease-out" },
    );
  }, [done]);

  return (
    <div className="crossing" aria-hidden="true">
      <div className="crossing-ahead">
        <span style={{ translate: `${at}% 0` }} />
      </div>
      <div className="crossing-behind">
        <span style={{ translate: `${at - 100}% 0` }} />
      </div>
      <span className="crossing-goal" />
      <div className="crossing-frog" style={{ translate: `${at}% 0` }}>
        <span ref={ring} className="crossing-ring" />
        <span ref={frog} className="crossing-hop">
          <Frog width={28} height={24} />
        </span>
      </div>
    </div>
  );
}
