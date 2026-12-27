/** Pure helpers for the courses pages and the Settings connect section (no DOM, no React): the node tests import them. */
import type { AuthoredCourse, AuthoringOverview } from "../../core/authoring";
import { ApiError } from "../api";

/** Mirrors the worker's PublishResult problems (that module needs D1 types, so it is not imported here). */
export type LessonProblems = { lessonId: string; problems: string[] };

/** The server publishes at most this many in one go (services/authoring.ts). */
export const MAX_PUBLISH = 50;

/** Drafts and pending edits: everything a Publish would make live. */
export function publishableIds(course: AuthoredCourse): string[] {
  return course.lessons.filter((l) => l.state !== "live").map((l) => l.id);
}

export type PublishItem = { id: string; version: string };
type Versioned = { id: string; draftUpdatedAt: string | null };

/** The body of a publish: each draft with the version the user was looking at. Live lessons have none. */
export function publishRequest(lessons: Versioned[]): PublishItem[] {
  return lessons.flatMap((l) => (l.draftUpdatedAt ? [{ id: l.id, version: l.draftUpdatedAt }] : []));
}

/** Which of the sent drafts are no longer the version that was shown (saved again, discarded or gone). */
export function staleIds(sent: PublishItem[], current: Versioned[]): string[] {
  const now = new Map(current.map((l) => [l.id, l.draftUpdatedAt]));
  return sent.filter((s) => now.get(s.id) !== s.version).map((s) => s.id);
}

export function draftsWaiting(overview: AuthoringOverview): number {
  return overview.courses.reduce((n, c) => n + publishableIds(c).length, 0);
}

export function lessonTitles(overview: AuthoringOverview | undefined): Map<string, string> {
  return new Map((overview?.courses ?? []).flatMap((c) => c.lessons.map((l) => [l.id, l.title] as const)));
}

/** A source is written by the learner's AI: only an https URL becomes a link, anything else stays text. */
export function safeSourceUrl(source: string): string | null {
  try {
    const url = new URL(source);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** The per-lesson problems of a refused publish (422), or null when `e` is some other failure. */
export function publishProblems(e: unknown): LessonProblems[] | null {
  if (!(e instanceof ApiError) || e.status !== 422) return null;
  const problems = (e.body as { problems?: unknown } | null | undefined)?.problems;
  if (!Array.isArray(problems) || problems.length === 0) return null;
  const valid = problems.every((p: Partial<LessonProblems> | null) => typeof p?.lessonId === "string" && Array.isArray(p.problems));
  return valid ? (problems as LessonProblems[]) : null;
}

export function problemsText(problems: LessonProblems[], titles: Map<string, string>): string {
  const blocks = problems.map(
    (p) => `Lesson "${titles.get(p.lessonId) ?? p.lessonId}" (${p.lessonId})\n${p.problems.map((x) => `- ${x}`).join("\n")}`,
  );
  return `Clueless could not publish these drafts. Fix every problem and save the drafts again.\n\n${blocks.join("\n\n")}`;
}

export const claudeCodeCommand = (address: string) => `claude mcp add --transport http clueless ${address}`;

export const starterPrompt =
  "Read the Clueless authoring guide, then help me plan a course on <your topic>. Show me the lesson list first, and save each lesson as a draft once I agree.";
