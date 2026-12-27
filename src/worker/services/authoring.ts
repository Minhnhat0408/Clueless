import type { AuthoredLessonDetail, AuthoringOverview, LessonPayload, WeakCard } from "../../core/authoring";

/** Every function is scoped to rows whose author_id is `userId`: another user's or a seed row is a 404. */

export async function getAuthoring(_db: D1Database, _userId: number): Promise<AuthoringOverview> {
  throw new Error("not implemented");
}

export async function getAuthoredLesson(_db: D1Database, _userId: number, _lessonId: string): Promise<AuthoredLessonDetail> {
  throw new Error("not implemented");
}

/** Creates a hidden course (retired = 1) that appears in the app once its first lesson is published. */
export async function createCourse(_db: D1Database, _userId: number, _name: string): Promise<{ id: string; name: string }> {
  throw new Error("not implemented");
}

export type SaveDraftInput = { courseId: string; lessonId?: string; order?: number; lesson: unknown };
export type SaveDraftResult = { ok: true; lessonId: string; state: "draft" | "edited" } | { ok: false; problems: string[] };

/** Validates and stores a draft; content problems come back all at once in `problems`, not as an exception. */
export async function saveDraft(_db: D1Database, _userId: number, _input: SaveDraftInput, _now: Date): Promise<SaveDraftResult> {
  throw new Error("not implemented");
}

export type PublishResult = { ok: true; published: string[] } | { ok: false; problems: { lessonId: string; problems: string[] }[] };

/** Browser only, never an MCP tool: makes these drafts live in one atomic batch, all or nothing. */
export async function publishDrafts(_db: D1Database, _userId: number, _lessonIds: string[]): Promise<PublishResult> {
  throw new Error("not implemented");
}

/** Browser only. */
export async function discardDraft(_db: D1Database, _userId: number, _lessonId: string): Promise<void> {
  throw new Error("not implemented");
}

/** Browser only: retires the live lesson and its items and drops its draft. Progress rows are kept. */
export async function removeLesson(_db: D1Database, _userId: number, _lessonId: string): Promise<void> {
  throw new Error("not implemented");
}

/** Browser only: the same for a whole course (sets removed_at). */
export async function removeCourse(_db: D1Database, _userId: number, _courseId: string, _now: Date): Promise<void> {
  throw new Error("not implemented");
}

/** The user's most-forgotten cards in their own courses, worst first. */
export async function getWeakCards(_db: D1Database, _userId: number, _limit: number): Promise<WeakCard[]> {
  throw new Error("not implemented");
}

export type { LessonPayload };
