import { BUSY_REVIEW_CAP, LOW_RUNWAY_BELOW, type PauseReason, type PlanInput, type TodayPlan } from "./types";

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

  const dayCap = busy ? Math.min(BUSY_REVIEW_CAP, settings.maxReviewsPerDay) : settings.maxReviewsPerDay;

  return {
    studyDay: input.studyDay,
    reviews: { due: input.dueCount, remainingCap: Math.max(0, dayCap - input.reviewsDoneToday) },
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
