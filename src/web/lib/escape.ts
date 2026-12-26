import type { HeatmapDay } from "../../core/types";

const some = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** What the learner did on `day`, for the escape show. Lessons are not in the heatmap, so a lessons-only day gets the plain line. */
export function escapeSummary(days: Pick<HeatmapDay, "day" | "reviews" | "tests">[], day: string): string {
  const d = days.find((x) => x.day === day);
  const parts = [d?.reviews ? some(d.reviews, "card") : "", d?.tests ? some(d.tests, "question") : ""].filter(Boolean);
  return parts.length ? `${parts.join(" and ")} today` : "All of today's steps are done";
}
