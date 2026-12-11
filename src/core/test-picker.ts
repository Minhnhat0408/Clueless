/** A question the user could be tested on: its topic is completed; `dueAt` is null until first graded. */
export interface TestCandidate {
  id: string;
  /** Study day (`YYYY-MM-DD`) the question's topic was completed. */
  topicCompletedDay: string;
  /** ISO-8601 UTC due time from question_state, or null if never graded. */
  dueAt: string | null;
}

export interface PickInput {
  candidates: TestCandidate[];
  answeredToday: Set<string>;
  /** Current study day, `YYYY-MM-DD`. */
  today: string;
  /** Current instant as an ISO-8601 UTC string (same format as `dueAt`). */
  now: string;
  size: number;
}

/**
 * Whether a question may be tested now (ignoring whether it was already answered today): its topic was
 * completed before `today` and it was never graded or is due by `now`. Shared by the picker and
 * POST /api/test/answer so both apply the same rule.
 */
export function isDueForTest(c: TestCandidate, today: string, now: string): boolean {
  return c.topicCompletedDay < today && (c.dueAt === null || c.dueAt <= now);
}

/**
 * Daily test (FR5). Eligible = `isDueForTest` and not answered today. Order: overdue (oldest `dueAt`) first, then never-seen by oldest `topicCompletedDay`;
 * ties by id. At most `size` ids.
 */
export function pickTestQuestions(input: PickInput): string[] {
  const { today, now, answeredToday } = input;
  const eligible = input.candidates.filter((c) => isDueForTest(c, today, now) && !answeredToday.has(c.id));
  const overdue = eligible.filter((c) => c.dueAt !== null).sort((a, b) => cmp(a.dueAt!, b.dueAt!) || cmp(a.id, b.id));
  const unseen = eligible
    .filter((c) => c.dueAt === null)
    .sort((a, b) => cmp(a.topicCompletedDay, b.topicCompletedDay) || cmp(a.id, b.id));
  return [...overdue, ...unseen].slice(0, Math.max(0, input.size)).map((c) => c.id);
}

/** Plain code-unit order (ISO times, study days and slug ids all sort correctly this way). */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
