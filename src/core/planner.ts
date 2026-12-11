import { BUSY_REVIEW_CAP, LOW_RUNWAY_BELOW, type PauseReason, type PlanInput, type Settings, type TodayPlan } from "./types";

/** Reviews still allowed today (FR7, FR14): busy days cap the whole day at BUSY_REVIEW_CAP. */
export function remainingReviewCap(settings: Settings, busy: boolean, reviewsDoneToday: number): number {
  const dayCap = busy ? Math.min(BUSY_REVIEW_CAP, settings.maxReviewsPerDay) : settings.maxReviewsPerDay;
  return Math.max(0, dayCap - reviewsDoneToday);
}

/**
 * Today screen plan (FR6, FR7, FR13, FR14). Pure: all counts are gathered by the today service.
 * Pause priority: busy > backlog (due > backlogPause) > pending (un-introduced cards > newCardsPerDay).
 */
export function planToday(input: PlanInput): TodayPlan {
  const { settings, busy } = input;

  let pauseReason: PauseReason | null = null;
  if (busy) pauseReason = "busy";
  else if (input.dueCount > settings.backlogPause) pauseReason = "backlog";
  else if (input.pendingNewCards > settings.newCardsPerDay) pauseReason = "pending";
  const paused = pauseReason !== null;

  return {
    studyDay: input.studyDay,
    reviews: { due: input.dueCount, remainingCap: remainingReviewCap(settings, busy, input.reviewsDoneToday) },
    test: { remaining: busy ? 0 : input.testRemaining },
    lessons: input.tracks.map((t) => {
      const doneForToday = t.completedToday >= t.lessonsPerDay;
      return {
        trackId: t.id,
        trackName: t.name,
        topic: paused || doneForToday ? null : t.next,
        doneForToday,
      };
    }),
    pausedNewLessons: paused,
    pauseReason,
    busy,
    lowRunway: input.tracks
      .filter((t) => t.remainingTopics < LOW_RUNWAY_BELOW)
      .map((t) => ({ trackId: t.id, remainingTopics: t.remainingTopics })),
    streak: input.streak,
  };
}
