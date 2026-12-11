/**
 * Pure helpers for the daily-test page (no DOM, no React): the node test project imports them.
 */
import { parseScoreLine } from "../../core/grading";
import type { Score } from "../../core/types";
import { ApiError, AuthExpiredError } from "../api";

/** Server limit for the grading note (POST /api/test/grade). */
export const MAX_NOTE = 1000;
/** Server limit for a free answer (POST /api/test/answer). */
export const MAX_ANSWER = 5000;

/**
 * Display order for `n` mcq choices: a Fisher–Yates shuffle of the indices 0..n-1. `order[displayPos]` is the
 * authored (original) index, which is what the server expects back.
 */
export function shuffledOrder(n: number, random: () => number = Math.random): number[] {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

const CONFLICT_MESSAGES: Record<string, string> = {
  already_answered: "Câu này đã làm hôm nay",
  not_due: "Câu này chưa đến hạn",
  already_graded: "Đã chấm rồi",
  conflict: "Xung đột dữ liệu — bỏ qua câu này",
};

export interface TestErrorAction {
  /** Toast text; null = say nothing here (session expiry: the ReloginBanner handles it). */
  message: string | null;
  /** true = this question can't be continued: move on to the next one. false = stay and allow a retry. */
  skip: boolean;
}

/** What the test page does with a failed answer/grade request. */
export function testErrorAction(e: unknown): TestErrorAction {
  if (e instanceof AuthExpiredError) return { message: null, skip: false };
  if (e instanceof ApiError) {
    if (e.status === 409) return { message: CONFLICT_MESSAGES[e.message] ?? "Câu này không làm được nữa", skip: true };
    if (e.status === 404) return { message: "Câu hỏi không còn nữa — bỏ qua", skip: true };
    return { message: e.message || "Có lỗi xảy ra", skip: false };
  }
  return { message: e instanceof Error && e.message ? e.message : "Có lỗi xảy ra", skip: false };
}

export interface GradeChoice {
  score: Score;
  grader: "self" | "claude";
  note?: string;
}

/**
 * The grade "Lưu điểm" would send: a self-grade button wins over the pasted line; otherwise the parsed
 * `SCORE: n/3 · thiếu: …` line (grader "claude", note trimmed to the server limit). null = nothing to save.
 */
export function gradeChoice(pasted: string, selfScore: Score | null): GradeChoice | null {
  if (selfScore !== null) return { score: selfScore, grader: "self" };
  const parsed = parseScoreLine(pasted);
  if (!parsed) return null;
  const note = parsed.note.slice(0, MAX_NOTE);
  return note ? { score: parsed.score, grader: "claude", note } : { score: parsed.score, grader: "claude" };
}

/** Live preview under the paste box. */
export function pastePreview(pasted: string): { ok: boolean; text: string } | null {
  if (!pasted.trim()) return null;
  const parsed = parseScoreLine(pasted);
  if (!parsed) return { ok: false, text: "Không đọc được điểm — tự chấm bên dưới" };
  const missing = parsed.note && !/^không\.?$/i.test(parsed.note) ? ` · thiếu: ${parsed.note}` : "";
  return { ok: true, text: `Điểm: ${parsed.score}/3${missing}` };
}
