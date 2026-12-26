import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../ambient";
import { splash } from "../scene";
import { Frog } from "./icons";

/** When each landing of the happy hop (review.css `frog-happy`) touches the pad, with its force. */
const LANDINGS: [ms: number, force: number][] = [
  [640, 0.8],
  [1060, 0.4],
];

/** The frog on its pad at the end of a session: two hops and their rings when there is something to be happy about. */
export function FrogFinish({ happy, flower }: { happy: boolean; flower?: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!happy || prefersReducedMotion()) return;
    const timers = LANDINGS.map(([ms, force]) =>
      setTimeout(() => {
        const b = el.current?.getBoundingClientRect();
        if (b) splash(b.left + b.width / 2, force);
      }, ms),
    );
    return () => timers.forEach(clearTimeout);
  }, [happy]);
  return (
    <div ref={el} className="frog-finish" data-happy={happy ? "" : undefined} aria-hidden="true">
      <span className="frog-finish-ring" />
      <span className="frog-finish-ring" />
      <svg className="frog-finish-pad" viewBox="0 0 120 26" width={120} height={26}>
        <ellipse cx="60" cy="14" rx="56" ry="11" fill="var(--done)" />
        <path d="M60 14 112 7.5M60 14 100 23M60 14 14 19" stroke="var(--done-ink)" strokeOpacity="0.22" strokeWidth="1.2" />
        {flower && (
          <g className="bloom-flower">
            <ellipse cx="101" cy="7" rx="4.5" ry="6.5" fill="#f6d2dc" />
            <ellipse cx="95" cy="8.5" rx="6" ry="4" fill="#f6d2dc" />
            <ellipse cx="107" cy="8.5" rx="6" ry="4" fill="#f6d2dc" />
            <circle cx="101" cy="9" r="2.6" fill="#e9a23b" />
          </g>
        )}
      </svg>
      <Frog className="frog-finish-frog" width={64} height={56} />
    </div>
  );
}

const COUNT_MS = 700;

/** Counts up to `value` on screen; assistive tech gets the final number straight away. */
export function CountUp({ value }: { value: number }) {
  const [shown, setShown] = useState(() => (prefersReducedMotion() ? value : 0));
  const now = useRef(shown);
  useEffect(() => {
    const from = now.current;
    const set = (n: number) => {
      now.current = n;
      setShown(n);
    };
    if (from === value) return;
    if (prefersReducedMotion()) return set(value);
    const start = performance.now();
    let raf = requestAnimationFrame(function tick(t) {
      const k = Math.min(1, Math.max(0, t - start) / COUNT_MS);
      set(Math.round(from + (value - from) * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return (
    <>
      <span className="sr-only">{value}</span>
      <span aria-hidden="true" className="tabular-nums">
        {shown}
      </span>
    </>
  );
}
