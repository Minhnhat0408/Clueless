// Lessons a user writes with their own AI over MCP: shared types and limits (worker, MCP tools and web).

import type { CourseSettings, CourseVisibility } from "./catalog";

/** The seeded track (content/domains.yaml) that holds every authored course. */
export const AUTHORED_TRACK_ID = "mine";

/** Ids of authored rows start with `u<userId>-`; the seed validator rejects such ids. */
export const AUTHORED_ID = /^u\d+-/;

export const AUTHORING_LIMITS = {
  /** Courses per user that are not removed. */
  courses: 20,
  /** Lessons per user, live and new drafts together. */
  lessons: 300,
  courseName: 80,
  title: 140,
  section: 60,
  body: 30_000,
  preQuestion: 500,
  sources: 10,
  source: 500,
  cards: 12,
  questions: 8,
  /** Any single card or question text (front, back, extra, prompt, choice, explanation, model answer, rubric point). */
  text: 2_000,
} as const;

/** Local names inside one lesson: `c01`, `q01`. The stored id is `<lessonId>-<ref>`. Keeping a ref keeps its review history. */
export type LessonCard = { ref: string; kind: "qa" | "cloze" | "produce"; front: string; back: string; extra?: string };
export type LessonQuestion =
  | { ref: string; kind: "mcq"; prompt: string; choices: string[]; answerIndex: number; explanation: string; relatedCards?: string[] }
  | { ref: string; kind: "free"; prompt: string; modelAnswer: string; rubric: string[]; relatedCards?: string[] };

export type LessonPayload = {
  title: string;
  section?: string;
  sources: string[];
  preQuestions: string[];
  /** Markdown. `[[lesson-id|label]]` may link to the author's own lessons only. */
  body: string;
  cards: LessonCard[];
  questions: LessonQuestion[];
};

/** draft = never published; live = published, no pending change; edited = published, with a newer draft waiting. */
export type AuthoredLessonState = "draft" | "live" | "edited";
export type AuthoredLesson = {
  id: string;
  /** Of the draft when there is one. */
  title: string;
  order: number;
  state: AuthoredLessonState;
  cards: number;
  questions: number;
  /** ISO time of the draft's last save; null when live. */
  draftUpdatedAt: string | null;
};
export type AuthoredCourse = CourseSettings & {
  id: string;
  /** Path part of the share link /c/<slug>; null until first shared. */
  slug: string | null;
  /** People studying it, the author not counted. */
  learners: number;
  lessons: AuthoredLesson[];
};
/** What the MCP tool list_courses returns: only courses that can be edited over MCP. */
export type AuthoringOverview = { courses: AuthoredCourse[] };

/** A course of the app owner that comes from the content files, so it can't be edited in the app or over MCP. */
export type SeedCourse = {
  id: string;
  name: string;
  visibility: CourseVisibility;
  /** Its page is /c/:slug; null when it isn't shared. */
  slug: string | null;
  lessons: number;
  planned: number;
  learners: number;
};
/** GET /api/authoring. `seed` is empty for everyone but the app owner. */
export type YourCourses = AuthoringOverview & { seed?: SeedCourse[] };

/** GET /api/authoring/lessons/:id : the draft when there is one, else the live version. */
export type AuthoredLessonDetail = {
  id: string;
  courseId: string;
  courseName: string;
  order: number;
  state: AuthoredLessonState;
  /** The draft's version, to send back when publishing it; null when live. */
  draftUpdatedAt: string | null;
  lesson: LessonPayload;
};

/** POST /api/authoring/publish: `version` = the draftUpdatedAt the user saw, so a draft re-saved since then is refused. */
export type PublishRequest = { lessons: { id: string; version: string }[] };

export type WeakCard = { lessonId: string; lessonTitle: string; ref: string; front: string; back: string; lapses: number; suspended: boolean };
