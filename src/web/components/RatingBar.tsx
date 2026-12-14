import type { Rating } from "../../core/types";
import { RATINGS } from "../lib/review";

/** Again reddish, Hard amber, Good lily, Easy clear water. Each pebble is cut a little differently. */
const TONE: Record<Rating, string> = {
  1: "bg-danger-soft text-danger rounded-[16px_12px_14px_18px]",
  2: "bg-accent-soft text-accent-text rounded-[12px_16px_18px_13px]",
  3: "bg-done-soft text-done-text rounded-[17px_13px_12px_16px]",
  4: "bg-info-soft text-info rounded-[13px_18px_15px_12px]",
};

interface RatingBarProps {
  intervals: Record<Rating, string>;
  /** Rating whose POST is in flight: every button is disabled, this one shows it is saving. */
  pending: Rating | null;
  onRate: (rating: Rating) => void;
}

/** Again / Hard / Good / Easy with each rating's next interval. Keys 1–4 are handled by the page. */
export function RatingBar({ intervals, pending, onRate }: RatingBarProps) {
  return (
    <div role="group" aria-label="How well did you remember?" className="grid grid-cols-4 gap-2">
      {RATINGS.map(({ rating, label }) => (
        <button
          key={rating}
          type="button"
          disabled={pending !== null}
          data-rating={rating}
          aria-keyshortcuts={String(rating)}
          aria-busy={pending === rating || undefined}
          onClick={() => onRate(rating)}
          className={`relative flex min-h-14 flex-col items-center justify-center px-1 py-1.5 shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,currentColor_28%,transparent),0_10px_18px_-14px_var(--stone-shadow)] transition-[opacity,transform] active:scale-[0.97] disabled:cursor-default ${TONE[rating]} ${
            pending !== null && pending !== rating ? "opacity-40" : ""
          } ${pending === rating ? "animate-pulse" : ""}`}
        >
          <span className="font-display text-base font-bold leading-tight">{label}</span>
          <span className="mt-0.5 text-xs tabular-nums opacity-80">{intervals[rating] ?? "—"}</span>
          <kbd
            aria-hidden="true"
            className="absolute right-1.5 top-1 hidden font-sans text-[10px] opacity-50 pointer-fine:block"
          >
            {rating}
          </kbd>
        </button>
      ))}
    </div>
  );
}
