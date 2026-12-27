import type { HeatmapDay, TodayPlan } from "../../core/types";

const some = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Share of the climb that the reviews are worth; the test and the first new lesson take the other two thirds. */
export const REVIEW_SHARE = 1 / 3;

export interface WayOut {
  out: boolean;
  /** 0 = at the water, 1 = over the rim. */
  climb: number;
  /** What is still needed, e.g. "24 cards, the test and 1 new lesson". Empty once out. */
  left: string;
  /** Lessons still open after the one that counts. */
  extra: number;
}

/**
 * The frog is out once the day's reviews and test are done and ONE new lesson is finished, however many domains are
 * switched on; the other lessons are extra. A part with nothing to do today counts as done.
 */
export function wayOut(plan: Pick<TodayPlan, "reviews" | "test" | "lessons">): WayOut {
  const cards = Math.min(plan.reviews.due, plan.reviews.remainingCap);
  const done = plan.reviews.done ?? 0; // absent while an old worker still answers
  const open = plan.lessons.filter((l) => !l.doneForToday && l.topic).length;
  const lesson = open === 0 || plan.lessons.some((l) => l.doneForToday);
  const test = plan.test.remaining === 0;
  const left = [cards > 0 ? some(cards, "card") : "", test ? "" : "the test", lesson ? "" : "1 new lesson"].filter(Boolean);
  return {
    out: left.length === 0,
    climb: (cards === 0 ? 1 : done / (done + cards)) * REVIEW_SHARE + ((test ? 1 : 0) + (lesson ? 1 : 0)) * ((1 - REVIEW_SHARE) / 2),
    left: left.length > 1 ? `${left.slice(0, -1).join(", ")} and ${left.at(-1)}` : (left[0] ?? ""),
    extra: lesson ? open : 0,
  };
}

/** What the learner did on `day`, for the escape show. Lessons are not in the heatmap, so a lessons-only day gets the plain line. */
export function escapeSummary(days: Pick<HeatmapDay, "day" | "reviews" | "tests">[], day: string): string {
  const d = days.find((x) => x.day === day);
  const parts = [d?.reviews ? some(d.reviews, "card") : "", d?.tests ? some(d.tests, "question") : ""].filter(Boolean);
  return parts.length ? `${parts.join(" and ")} today` : "You made it out today";
}
