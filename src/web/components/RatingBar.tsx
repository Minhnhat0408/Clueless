import type { Rating } from "../../core/types";
import { RATINGS } from "../lib/review";

const TONE: Record<Rating, string> = {
  1: "border-danger/30 bg-danger-soft text-danger",
  2: "border-warn/30 bg-warn-soft text-warn",
  3: "border-accent/30 bg-accent-soft text-accent",
  4: "border-info/30 bg-info-soft text-info",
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
    <div role="group" aria-label="Đánh giá mức nhớ" className="grid grid-cols-4 gap-2">
      {RATINGS.map(({ rating, label }) => (
        <button
          key={rating}
          type="button"
          disabled={pending !== null}
          aria-keyshortcuts={String(rating)}
          aria-busy={pending === rating || undefined}
          onClick={() => onRate(rating)}
          className={`relative flex min-h-14 flex-col items-center justify-center rounded-xl border px-1 py-1.5 transition-[opacity,transform] active:scale-[0.97] disabled:cursor-default ${TONE[rating]} ${
            pending !== null && pending !== rating ? "opacity-40" : ""
          } ${pending === rating ? "animate-pulse" : ""}`}
        >
          <span className="text-[15px] font-semibold leading-tight">{label}</span>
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
