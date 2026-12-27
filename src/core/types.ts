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

// ---------------------------------------------------------------------------
// API types shared by the worker and the web app (Task 5).
// ---------------------------------------------------------------------------

/** Per-user caps, editable in Settings. Lessons per day are per domain (see DomainPref). */
export interface Settings {
  newCardsPerDay: number;
  maxReviewsPerDay: number;
  testSize: number;
  /** New lessons pause while more than this many cards are due. */
  backlogPause: number;
}

/** A user's resolved setting for one domain: on/off and new lessons per day. */
export interface DomainPref {
  enabled: boolean;
  lessonsPerDay: number;
}

/** GET /api/settings/domains row: one live domain with the user's resolved pref and the content default. */
export interface DomainSetting {
  id: string;
  name: string;
  trackId: string;
  trackName: string;
  enabled: boolean;
  lessonsPerDay: number;
  defaultLessonsPerDay: number;
  /** Someone else's (or a seed) course the user joined, so it can be left; false for own courses and, for the app owner, every seed domain. */
  canLeave: boolean;
  /** The course page /c/<slug>, when it has one. */
  slug: string | null;
}

/** PUT /api/settings/domains body entry. */
export interface DomainSettingInput {
  id: string;
  enabled: boolean;
  lessonsPerDay: number;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = Object.freeze({
  newCardsPerDay: 15,
  maxReviewsPerDay: 150,
  testSize: 8,
  backlogPause: 200,
});

/** Busy mode (FR14): the whole day's review queue is capped at this many reviews. */
export const BUSY_REVIEW_CAP = 10;
/** Content runway warning (FR13): a domain with fewer unlearned topics than this is flagged. */
export const LOW_RUNWAY_BELOW = 5;

export interface TopicSummary {
  id: string;
  title: string;
  domainName: string;
}

/** One enabled domain's inputs to the Today plan (lessonsPerDay already resolved from the user's prefs). */
export interface DomainPlanInput {
  id: string;
  name: string;
  trackId: string;
  trackName: string;
  lessonsPerDay: number;
  completedToday: number;
  next: TopicSummary | null;
  remainingTopics: number;
}

export interface PlanInput {
  studyDay: string;
  settings: Settings;
  dueCount: number;
  pendingNewCards: number;
  busy: boolean;
  reviewsDoneToday: number;
  domains: DomainPlanInput[];
  testRemaining: number;
  streak: number;
  /** Left out by the reminder cron, which never shows them. */
  revival?: StreakRevival | null;
  revivedDay?: string | null;
}

/** A missed weekday that can still be revived (core/streak.ts revivalOf). */
export interface StreakRevival {
  missedDay: string;
  /** The streak before the missed day. */
  streak: number;
  /** Last study day to do it. */
  lastDay: string;
  /** Cards that were due by the end of the missed day and still are. 0 = any study today revives it. */
  cardsLeft: number;
}

export type PauseReason = "backlog" | "pending" | "busy";

export interface TodayPlan {
  studyDay: string;
  /** `due` = raw due count; `remainingCap` = reviews still allowed today; `done` = reviews made today. */
  reviews: { due: number; remainingCap: number; done: number };
  test: { remaining: number };
  /** One entry per enabled domain, in track order then domain order. */
  lessons: {
    domainId: string;
    domainName: string;
    trackId: string;
    trackName: string;
    topic: TopicSummary | null;
    doneForToday: boolean;
  }[];
  pausedNewLessons: boolean;
  pauseReason: PauseReason | null;
  busy: boolean;
  lowRunway: { domainId: string; remainingTopics: number }[];
  streak: number;
  revival: StreakRevival | null;
  /** The latest recently revived day (the client celebrates it once), or null. */
  revivedDay: string | null;
}

export interface TopicProgress {
  startedAt: string | null;
  completedAt: string | null;
  completedDay: string | null;
  preAnswers: string[] | null;
  /** The same questions answered again after reading (editable), null until saved. */
  postAnswers: string[] | null;
}

/** GET /api/topics/:id. `lessonMd` stays null until the lesson was started (answer-first, FR3). */
export interface TopicDetail {
  topic: TopicSummary & { trackId: string; roadmapUrl: string | null; sources: string[] };
  lessonMd: string | null;
  preQuestions: string[];
  progress: TopicProgress | null;
  /** Live topics whose lesson links here with [[id]], by order_index. */
  backlinks: TopicLink[];
}

// ---------------------------------------------------------------------------
// Library: free browsing of every live lesson (never writes topic_progress).
// ---------------------------------------------------------------------------

/** `planned` = roadmap entry not written yet (no lesson, cards or questions); wins over any progress. */
export type TopicStatus = "new" | "started" | "done" | "planned";

export interface TopicLink {
  id: string;
  title: string;
}

export interface LibraryTopic {
  id: string;
  title: string;
  domainId: string;
  order: number;
  status: TopicStatus;
  /** Roadmap group name (e.g. "Internet"); null when the frontmatter has none. */
  section: string | null;
  /** Ids of live topics this lesson links to. */
  links: string[];
}

export interface LibraryDomain {
  id: string;
  name: string;
  trackId: string;
  /** False when the user turned the domain off in Settings: still readable, just not studied. */
  enabled: boolean;
  topics: LibraryTopic[];
}

/** GET /api/library, in domains.yaml order (track, domain, then topic order_index). */
export interface LibraryResponse {
  tracks: { id: string; name: string; domains: LibraryDomain[] }[];
}

export interface SearchHit {
  id: string;
  title: string;
  domainName: string;
  status: TopicStatus;
  snippet: string | null;
}

/** GET /api/library/topics/:id: the lesson and cards, readable without starting the topic. */
export interface LibraryTopicDetail {
  topic: TopicDetail["topic"];
  status: TopicStatus;
  /** "" for a planned topic. */
  lessonMd: string;
  /** Always [] for a planned topic. */
  cards: { id: string; kind: "qa" | "cloze" | "produce"; front: string; back: string; extra: string | null }[];
  backlinks: TopicLink[];
  /** Quoted roadmap.sh description for a planned topic's summary page; null for a written lesson. */
  roadmapSummary: string | null;
}

export interface CompleteResult {
  /** Cards introduced into FSRS by this call (may include older completed topics' leftovers). */
  introduced: number;
  /** This topic's cards still waiting for a future day's new-card budget. */
  queued: number;
}

// ---------------------------------------------------------------------------
// FSRS review (FR4).
// ---------------------------------------------------------------------------

/** GET /api/review/queue item. */
export interface ReviewCard {
  cardId: string;
  kind: "qa" | "cloze" | "produce";
  front: string;
  back: string;
  extra?: string;
  /** Lets the card link to its lesson in the library (free reading, no progress). */
  topicId: string;
  topicTitle: string;
  domainName: string;
  /** Interval preview per rating, e.g. `{ 1: "10m", 3: "4d" }`. */
  intervals: Record<Rating, string>;
}

// ---------------------------------------------------------------------------
// Daily test (Task 7, FR5).
// ---------------------------------------------------------------------------

/** GET /api/test/today item. Never carries the answer, explanation, model answer or rubric. */
export interface TestQuestion {
  questionId: string;
  kind: "mcq" | "free";
  prompt: string;
  /** mcq only, in authored order: the client shuffles for display and posts back the original index. */
  choices?: string[];
  topicTitle: string;
}

/** POST /api/test/answer for an mcq: graded and scheduled immediately. */
export interface McqAnswerResult {
  attemptId: number;
  correct: boolean;
  answerIndex: number;
  explanation: string;
}

/** POST /api/test/answer for a free question: ungraded until POST /api/test/grade. */
export interface FreeAnswerResult {
  attemptId: number;
  modelAnswer: string;
  rubric: string[];
  gradingPrompt: string;
}

export type AnswerResult = McqAnswerResult | FreeAnswerResult;

/** POST /api/test/grade body. */
export interface GradeInput {
  attemptId: number;
  score: Score;
  grader: "self" | "claude";
  note?: string;
}

// ---------------------------------------------------------------------------
// Progress (FR10, FR18). The single definition: src/worker/services/progress.ts returns these.
// ---------------------------------------------------------------------------

export interface DomainProgress {
  id: string;
  name: string;
  trackName: string;
  /** Completed written topics. */
  done: number;
  /** Written (not planned) live topics. */
  total: number;
  /** Planned (not yet written) live topics: the roadmap size is `total + planned`. */
  planned: number;
}

/** GET /api/progress */
export interface ProgressSummary {
  domains: DomainProgress[];
  /** Share of review-state reviews (last 30 study days) not rated Again; null without any. */
  retention30d: number | null;
  reviews30d: number;
  streak: number;
}

/** GET /api/progress/heatmap item: active study days only. */
export interface HeatmapDay {
  day: string;
  reviews: number;
  tests: number;
  correct: number;
}

/** GET /api/progress/mastery item. */
export interface TopicMastery {
  topicId: string;
  title: string;
  domainId: string;
  /** Mean score/3 of the last 5 graded attempts; null when never graded. */
  accuracy: number | null;
  attempts: number;
}

/** GET /api/me */
export interface Me {
  userId: number;
  email: string;
  /** Shown as the author of shared courses; null until picked. */
  displayName: string | null;
  isOwner: boolean;
}
