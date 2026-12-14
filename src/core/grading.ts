import { stripGlosses } from "./gloss";
import type { Score } from "./types";

export const SCORE_FORMAT_LINE = 'SCORE: <0-3>/3 · missing: <missing points, or "none">';

/**
 * Keys of the score line before the English UI. Answers pasted back from Claude may still use them,
 * so the parser accepts both. (The only Vietnamese left in src/, allow-listed by no-vietnamese-ui.test.)
 */
const LEGACY_KEYS = { missing: "thiếu", none: "không" } as const;

const TASK_LINE = "Grade the learner's answer on a 0–3 scale against the rubric below.";

/**
 * Copy-paste prompt for grading a free-text answer in Claude (FR5). With `domainName` the grader role
 * is a strict examiner of that domain (e.g. "Backend", "Business Japanese"); without it, the
 * original senior backend reviewer. Gloss markup is reduced to its surface (the grader needs the text, not the
 * learner's translations).
 */
export function buildGradingPrompt(
  q: { prompt: string; modelAnswer: string; rubric: string[] },
  userAnswer: string,
  opts: { domainName?: string } = {},
): string {
  const role = opts.domainName
    ? `You are a strict examiner of ${opts.domainName}.`
    : "You are a senior backend engineer doing a very strict review.";
  return [
    `${role} ${TASK_LINE}`,
    "",
    "Scale: 0 = wrong or no real answer; 1 = only a small part is right; 2 = the main idea is right but an important point is missing; 3 = right and covers every rubric point.",
    "The learner may answer in English or in Japanese. Write your feedback in English.",
    "",
    "## Question",
    stripGlosses(q.prompt),
    "",
    "## Model answer",
    stripGlosses(q.modelAnswer),
    "",
    "## Rubric",
    ...q.rubric.map((r) => `- ${stripGlosses(r)}`),
    "",
    "## Learner's answer",
    userAnswer,
    "",
    "## Instructions",
    "Briefly list what is wrong and what is missing compared with the rubric. Don't praise, and don't add ideas that aren't in the rubric.",
    "The last line of your reply MUST be exactly in this format (a single line):",
    SCORE_FORMAT_LINE,
  ].join("\n");
}

const MISSING_KEY = `(?:missing|${LEGACY_KEYS.missing})`;
const SCORE_RE = new RegExp(
  String.raw`SCORE\s*:\s*(\d)\s*\/\s*(\d)(?!\d)(?:[ \t]*[·・|\-—–,:][ \t]*(?:${MISSING_KEY}[ \t]*:[ \t]*)?(.*))?`,
  "gi",
);

export function parseScoreLine(text: string): { score: Score; note: string } | null {
  const cleaned = text
    .replace(/[*`]/g, "")
    .replace(/：/g, ":")
    .replace(/／/g, "/");
  let last: RegExpExecArray | null = null;
  for (const m of cleaned.matchAll(SCORE_RE)) last = m;
  if (!last) return null;
  const score = Number(last[1]);
  if (Number(last[2]) !== 3 || score < 0 || score > 3) return null;
  return { score: score as Score, note: (last[3] ?? "").trim() };
}

/** True when a parsed note means "nothing missing": "none" (or the legacy key), with an optional period. */
export function isNoneNote(note: string): boolean {
  return new RegExp(`^(?:none|${LEGACY_KEYS.none})\\.?$`, "i").test(note.trim());
}
