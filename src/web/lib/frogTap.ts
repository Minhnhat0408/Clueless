/** Plays the frog's tricks. Moves only the drawing inside the svg, so the climb's hop is untouched. */
import type { Trick } from "./tricks";

/** Squash from the feet (the CSS transform-origin), but turn around the belly, 13 px higher. */
const up = (y: number, sx = 1, sy = 1, rot = 0) =>
  `translateY(${y - 13}px) rotate(${rot}deg) translateY(13px) scale(${sx}, ${sy})`;
const RISE = "cubic-bezier(.2,.7,.4,1)";
const FALL = "cubic-bezier(.6,0,.8,.4)";

function jump(height: number, spin = 0): Keyframe[] {
  return [
    { transform: up(0) },
    { transform: up(0, 1.14, 0.8), offset: 0.18, easing: RISE },
    { transform: up(-height, 0.94, 1.1, spin / 2), offset: 0.5, easing: FALL },
    { transform: up(0, 1.16, 0.8, spin), offset: 0.8 },
    { transform: up(0, 0.97, 1.05, spin), offset: 0.91 },
    { transform: up(0, 1, 1, spin) },
  ];
}

const BODY: Record<Trick, { frames: Keyframe[]; ms: number; lands: number[] }> = {
  hop: { frames: jump(22), ms: 560, lands: [0.8] },
  spin: { frames: jump(34, 360), ms: 760, lands: [0.8] },
  // Still while it aims, then a swallow.
  fly: {
    frames: [
      { transform: up(0) },
      { transform: up(0, 1.06, 0.93), offset: 0.5 },
      { transform: up(0, 0.96, 1.05), offset: 0.58 },
      { transform: up(0), offset: 0.72 },
      { transform: up(0, 1.12, 0.88), offset: 0.84 },
      { transform: up(0) },
    ],
    ms: 1000,
    lands: [],
  },
  bounce: {
    frames: [
      { transform: up(0, 1.1, 0.85), easing: RISE },
      { transform: up(-14, 0.95, 1.08, -8), offset: 0.2, easing: FALL },
      { transform: up(0, 1.12, 0.84), offset: 0.38, easing: RISE },
      { transform: up(-10, 0.97, 1.05, 8), offset: 0.55, easing: FALL },
      { transform: up(0, 1.1, 0.87), offset: 0.7, easing: RISE },
      { transform: up(-4), offset: 0.83, easing: FALL },
      { transform: up(0) },
    ],
    ms: 900,
    lands: [0.38, 0.7],
  },
};

/** Plays a trick on the Frog svg; `onLand` fires at each landing. A new tap cuts the last one short. */
export function playTrick(svg: SVGSVGElement, trick: Trick, onLand: () => void): void {
  const part = (name: string) => svg.querySelector<SVGElement>(`.frog-${name}`);
  const parts = { body: part("hop"), ring: part("ring"), tongue: part("tongue"), fly: part("fly") };
  for (const el of Object.values(parts)) for (const a of el?.getAnimations() ?? []) if (!(a instanceof CSSAnimation)) a.cancel();

  const { frames, ms, lands } = BODY[trick];
  parts.body?.animate(frames, ms);
  lands.forEach((at, i) => {
    const ring = parts.ring?.animate(
      [
        { transform: "scale(0.3)", opacity: 0.9 },
        { transform: "scale(1.5)", opacity: 0 },
      ],
      { duration: 620, delay: at * ms, easing: "ease-out", composite: i ? "add" : "replace" },
    );
    if (ring) window.setTimeout(() => ring.playState !== "idle" && onLand(), at * ms);
  });
  if (trick === "fly") {
    parts.fly?.animate(
      [
        { transform: "translate(-16px, -8px)", opacity: 0 },
        { transform: "translate(-6px, 4px)", opacity: 1, offset: 0.15 },
        { transform: "translate(3px, -4px)", opacity: 1, offset: 0.32 },
        { transform: "none", opacity: 1, offset: 0.52 },
        { transform: "none", opacity: 1, offset: 0.58 },
        { transform: "translate(31px, 17px)", opacity: 1, offset: 0.68 },
        { transform: "translate(31px, 17px)", opacity: 0, offset: 0.69 },
        { transform: "translate(31px, 17px)", opacity: 0 },
      ],
      ms,
    );
    parts.tongue?.animate(
      [
        { transform: "scale(0)", opacity: 1, offset: 0 },
        { transform: "scale(0)", opacity: 1, offset: 0.5 },
        { transform: "scale(1)", opacity: 1, offset: 0.58 },
        { transform: "scale(0)", opacity: 1, offset: 0.68 },
        { transform: "scale(0)", opacity: 1, offset: 1 },
      ],
      ms,
    );
  }
}
