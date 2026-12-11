const DAY_MS = 86_400_000;

function isWeekend(day: string): boolean {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6;
}

function prevDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}

/**
 * Consecutive active study days ending today. A day is active with ≥ 1 review, test attempt, completed
 * lesson, or busy mode (the worker's STREAK_DAYS_SQL gathers them). Inactive today does not break the streak yet;
 * inactive weekend days are skipped; any inactive weekday breaks it.
 */
export function computeStreak(activeDays: string[], today: string): number {
  const active = new Set(activeDays);
  let count = 0;
  let day = today;
  if (!active.has(day)) day = prevDay(day);
  // Bound the walk: can't exceed the number of distinct active days plus weekend gaps.
  const limit = active.size * 4 + 8;
  for (let i = 0; i < limit; i++) {
    if (active.has(day)) count++;
    else if (!isWeekend(day)) break;
    day = prevDay(day);
  }
  return count;
}
