import type { DefaultScheduler } from "ts-fsrs";

export type Scheduler = Awaited<ReturnType<typeof DefaultScheduler>>;

/**
 * Card shape produced by DefaultScheduler (FSRS-7). Hand-written because ts-fsrs 6.0.1's derived card
 * types are inconsistent (newCard/review output lacks `stabilityFast` while review input requires it),
 * so no derived alias type-checks end to end. src/core/fsrs.ts is the only place that casts at the
 * library boundary.
 */
export interface FsrsCard {
  stability: number;
  stabilityFast: number;
  difficulty: number;
  /** 0 New, 1 Learning, 2 Review, 3 Relearning */
  state: 0 | 1 | 2 | 3;
  scheduleStatus: "new" | "learning" | "review";
  dueAt: Date;
  lastReviewAt: Date | null;
  cardId: string | number;
  reps: number;
  lapses: number;
  scheduledDays: number;
  learningStep: number;
}

/** 1 = Again, 2 = Hard, 3 = Good, 4 = Easy */
export type Rating = 1 | 2 | 3 | 4;
/** LLM grading score, 0..3 */
export type Score = 0 | 1 | 2 | 3;
