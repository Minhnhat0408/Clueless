// Topic mastery (FR18), shared by GET /api/progress/mastery and `npm run report` so both agree.

/** Mastery = mean accuracy of this many most recent graded attempts per topic. */
export const MASTERY_WINDOW = 5;
export const MAX_SCORE = 3;

/**
 * Mean accuracy (score / 3) over the newest `MASTERY_WINDOW` of `scoresNewestFirst` (graded attempts only,
 * newest first by answered_at DESC, id DESC). `accuracy` is null when never graded; `attempts` counts all.
 */
export function masteryFromAttempts(scoresNewestFirst: number[]): { accuracy: number | null; attempts: number } {
  const recent = scoresNewestFirst.slice(0, MASTERY_WINDOW);
  const accuracy = recent.length === 0 ? null : recent.reduce((s, x) => s + x, 0) / (recent.length * MAX_SCORE);
  return { accuracy, attempts: scoresNewestFirst.length };
}

/** Groups attempt rows (already ordered newest first) into per-topic score lists; ungraded (null) rows are skipped. */
export function scoresByTopic(rows: { topicId: string; score: number | null }[]): Map<string, number[]> {
  const scores = new Map<string, number[]>();
  for (const r of rows) {
    if (r.score === null) continue;
    const list = scores.get(r.topicId);
    if (list) list.push(r.score);
    else scores.set(r.topicId, [r.score]);
  }
  return scores;
}
