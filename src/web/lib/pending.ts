/**
 * Pending free-answer grades (pure; the node test project imports it). A free answer is stored ungraded until
 * POST /api/test/grade, and grading sends the user out of the app (copy prompt → Claude → back). An iOS PWA is
 * often reloaded after being backgrounded, so each ungraded attempt is stashed in localStorage and /test offers
 * it again first. The server cannot list pending attempts, so without this the grade would be lost.
 */
import { addDays } from "../../core/day";
import type { FreeAnswerResult } from "../../core/types";

export const PENDING_KEY = "clueless:pending-grades";
/** Entries from more than this many study days ago are dropped. */
export const PENDING_MAX_AGE_DAYS = 2;

export interface PendingGrade {
  /** Owner (from /api/me); null when it was unknown at answer time. */
  email: string | null;
  questionId: string;
  clientAttemptId: string;
  attemptId: number;
  studyDay: string;
  topicTitle: string;
  /** The question prompt (markdown). */
  prompt: string;
  result: FreeAnswerResult;
}

function isStr(x: unknown): x is string {
  return typeof x === "string";
}

function isPending(x: unknown): x is PendingGrade {
  if (!x || typeof x !== "object") return false;
  const p = x as Record<string, unknown>;
  const r = p.result as Record<string, unknown> | null | undefined;
  return (
    (p.email === null || isStr(p.email)) &&
    isStr(p.questionId) &&
    isStr(p.clientAttemptId) &&
    Number.isInteger(p.attemptId) &&
    isStr(p.studyDay) &&
    /^\d{4}-\d{2}-\d{2}$/.test(p.studyDay) &&
    isStr(p.topicTitle) &&
    isStr(p.prompt) &&
    !!r &&
    typeof r === "object" &&
    r.attemptId === p.attemptId &&
    isStr(r.modelAnswer) &&
    isStr(r.gradingPrompt) &&
    Array.isArray(r.rubric) &&
    r.rubric.every(isStr)
  );
}

/** Stored JSON → valid entries (anything malformed is dropped). */
export function parsePending(raw: string | null): PendingGrade[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    return Array.isArray(data) ? data.filter(isPending) : [];
  } catch {
    return [];
  }
}

/** Drops entries older than `PENDING_MAX_AGE_DAYS` study days (and any dated after today). */
export function prunePending(list: readonly PendingGrade[], today: string): PendingGrade[] {
  const oldest = addDays(today, -PENDING_MAX_AGE_DAYS);
  return list.filter((p) => p.studyDay >= oldest && p.studyDay <= today);
}

/** Entries this user may grade: their own, or ones whose owner was unknown (or when the user is unknown). */
export function pendingFor(list: readonly PendingGrade[], email: string | null): PendingGrade[] {
  return list.filter((p) => email === null || p.email === null || p.email === email);
}

export function addPending(list: readonly PendingGrade[], entry: PendingGrade): PendingGrade[] {
  return [...list.filter((p) => p.attemptId !== entry.attemptId), entry];
}

export function removePending(list: readonly PendingGrade[], attemptId: number): PendingGrade[] {
  return list.filter((p) => p.attemptId !== attemptId);
}
