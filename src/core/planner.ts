import { BUSY_REVIEW_CAP, LOW_RUNWAY_BELOW, type PauseReason, type PlanInput, type Settings, type TodayPlan } from "./types";

/** Reviews still allowed today (FR7, FR14): busy days cap the whole day at BUSY_REVIEW_CAP. */
export function remainingReviewCap(settings: Settings, busy: boolean, reviewsDoneToday: number): number {
  const dayCap = busy ? Math.min(BUSY_REVIEW_CAP, settings.maxReviewsPerDay) : settings.maxReviewsPerDay;
  return Math.max(0, dayCap - reviewsDoneToday);
}

/**
 * Today screen plan (FR6, FR7, FR13, FR14). Pure: all counts are gathered by the today service.
 * `input.domains` holds only the user's enabled domains: one lesson entry each, except lessonsPerDay 0 (omitted).
 * Pause priority: busy > backlog (due > backlogPause) > pending (un-introduced cards > newCardsPerDay).
 */
export function planToday(input: PlanInput): TodayPlan {
  const { settings, busy } = input;

  let pauseReason: PauseReason | null = null;
  if (busy) pauseReason = "busy";
  else if (input.dueCount > settings.backlogPause) pauseReason = "backlog";
  else if (input.pendingNewCards > settings.newCardsPerDay) pauseReason = "pending";
  const paused = pauseReason !== null;

  // lessonsPerDay 0 = review only: no lesson entry and no runway warning (its cards still reach review).
  const lessonDomains = input.domains.filter((d) => d.lessonsPerDay > 0);

  return {
    studyDay: input.studyDay,
    reviews: { due: input.dueCount, remainingCap: remainingReviewCap(settings, busy, input.reviewsDoneToday), done: input.reviewsDoneToday },
    test: { remaining: busy ? 0 : input.testRemaining },
    lessons: lessonDomains.map((d) => {
      const doneForToday = d.completedToday >= d.lessonsPerDay;
      return {
        domainId: d.id,
        domainName: d.name,
        trackId: d.trackId,
        trackName: d.trackName,
        topic: paused || doneForToday ? null : d.next,
        doneForToday,
      };
    }),
    pausedNewLessons: paused,
    pauseReason,
    busy,
    lowRunway: lessonDomains
      .filter((d) => d.remainingTopics < LOW_RUNWAY_BELOW)
      .map((d) => ({ domainId: d.id, remainingTopics: d.remainingTopics })),
    streak: input.streak,
    revival: input.revival ?? null,
    revivedDay: input.revivedDay ?? null,
  };
}
