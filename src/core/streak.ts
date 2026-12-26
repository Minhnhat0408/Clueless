const DAY_MS = 86_400_000;

function isWeekend(day: string): boolean {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6;
}

function prevDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);
}

function nextDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + DAY_MS).toISOString().slice(0, 10);
}

/**
 * Consecutive active study days ending today. A day is active with ≥ 1 review, test attempt, completed
 * lesson, busy mode, or a revived day (the worker's STREAK_DAYS_SQL gathers them). Inactive today does not break the streak yet;
 * inactive weekend days are skipped; any inactive weekday breaks it.
 */
export function computeStreak(activeDays: string[], today: string): number {
  const active = new Set(activeDays);
  return countBack(active, active.has(today) ? today : prevDay(today));
}

/** Active days in a row walking back from `from` (inactive weekend days are skipped). */
function countBack(active: Set<string>, from: string): number {
  let count = 0;
  let day = from;
  // Bound the walk: can't exceed the number of distinct active days plus weekend gaps.
  const limit = active.size * 4 + 8;
  for (let i = 0; i < limit; i++) {
    if (active.has(day)) count++;
    else if (!isWeekend(day)) break;
    day = prevDay(day);
  }
  return count;
}

export interface StreakGap {
  /** The one missed weekday that broke the streak. */
  missedDay: string;
  /** The streak as it was before that day (days studied in a row). */
  streak: number;
  /** Last study day on which it can still be revived: the next weekday. */
  lastDay: string;
}

/** The weekday before `today`: the only day a revival can restore. */
export function lastWeekday(today: string): string {
  let day = prevDay(today);
  while (isWeekend(day)) day = prevDay(day);
  return day;
}

/**
 * The missed day that can still be revived today, or null. Only the last weekday counts (so a missed Friday is
 * open until Monday), and only if a streak of at least 2 days ended right before it: two missed weekdays in a
 * row are gone for good.
 */
export function revivalOf(activeDays: string[], today: string): StreakGap | null {
  const active = new Set(activeDays);
  const missedDay = lastWeekday(today);
  if (active.has(missedDay)) return null;
  const streak = countBack(active, prevDay(missedDay));
  if (streak < 2) return null;
  let lastDay = nextDay(missedDay);
  while (isWeekend(lastDay)) lastDay = nextDay(lastDay);
  return { missedDay, streak, lastDay };
}
