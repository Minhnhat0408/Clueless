/** Answers drop into the water: rings on the page around what was pressed, and one in the pond behind (scene.ts). */
import type { Rating } from "../core/types";
import { prefersReducedMotion } from "./ambient";
import { splash } from "./scene";

/** How hard each rating lands: Again is a small plop, Easy the biggest splash. */
const FORCE: Record<Rating, number> = { 1: 0.3, 2: 0.5, 3: 0.85, 4: 1 };

/** Water rings from `el`, in the rating's colour. Drawn on <body> (fixed) so they outlast what was pressed. */
export function ripple(el: HTMLElement | null | undefined, rating: Rating, minSize = 0): void {
  if (!el) return;
  const b = el.getBoundingClientRect();
  const x = b.left + b.width / 2;
  const reduced = prefersReducedMotion();
  // The scene stands still under reduced motion: a ring would freeze on the water.
  if (!reduced) splash(x, FORCE[rating]);
  if (typeof el.animate !== "function") return;
  const size = Math.max(b.width, b.height, minSize);
  for (const delay of reduced ? [0] : [0, 120]) {
    const ring = document.createElement("span");
    ring.className = "ripple-ring";
    ring.setAttribute("aria-hidden", "true");
    ring.style.cssText = `width:${size}px;height:${size}px;left:${x - size / 2}px;top:${
      b.top + b.height / 2 - size / 2
    }px;--ripple:var(--rate-${rating})`;
    document.body.append(ring);
    const anim = reduced
      ? ring.animate([{ opacity: 0.7 }, { opacity: 0 }], { duration: 420, easing: "ease-out" })
      : ring.animate(
          [
            { transform: "scale(0.35)", opacity: 0.9 },
            { transform: "scale(2.7)", opacity: 0 },
          ],
          { duration: 700, delay, easing: "cubic-bezier(.2,.7,.3,1)", fill: "backwards" },
        );
    anim.onfinish = () => ring.remove();
    anim.oncancel = () => ring.remove();
  }
}
