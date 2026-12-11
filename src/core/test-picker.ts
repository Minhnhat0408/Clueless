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
 * Daily test (FR5). Eligible = topic completed before today, not answered today, never graded or due
 * by `now`. Order: overdue (oldest `dueAt`) first, then never-seen by oldest `topicCompletedDay`;
 * ties by id. At most `size` ids.
 */
export function pickTestQuestions(input: PickInput): string[] {
  const { today, now, answeredToday } = input;
  const eligible = input.candidates.filter(
    (c) => c.topicCompletedDay < today && !answeredToday.has(c.id) && (c.dueAt === null || c.dueAt <= now),
  );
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
