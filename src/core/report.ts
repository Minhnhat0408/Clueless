// Weakness report for content authoring (FR12): pure markdown renderer + small parsers.
// `scripts/report.ts` gathers the data (scripts/report-queries.sql) and writes reports/latest.md.
import { LOW_RUNWAY_BELOW } from "./types";

export interface ReportData {
  generatedAt: string;
  user: string;
  /** All live topics; `accuracy` is null when never graded (see src/core/mastery.ts). */
  topics: { id: string; title: string; domain: string; accuracy: number | null; attempts: number }[];
  flags: { cardId: string; front: string; reason: string; createdAt: string }[];
  leeches: { cardId: string; front: string; lapses: number }[];
  gradingNotes: { questionId: string; prompt: string; score: number; note: string | null; day: string }[];
  runway: { trackId: string; remainingTopics: number }[];
  reviews30d: number;
  retention30d: number | null;
  /** Newest R2 backup (backups/latest.json), or why it is unknown; null = unknown. */
  backup: { studyDay: string; createdAt: string; rows: number } | string | null;
}

const WEAKEST_LIMIT = 10;
const NOTES_LIMIT = 20;
const WEAK_SCORE_MAX = 1;
const SNIPPET_MAX = 140;
const NOTE_MAX = 300;
/** ts-fsrs `State.Review`; revlog_json.state is the card state BEFORE the review (same as getProgress). */
const STATE_REVIEW = 2;

/** One line, whitespace collapsed, truncated: keeps markdown list items intact. */
const oneLine = (s: string, max = SNIPPET_MAX): string => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const pct = (x: number): string => `${Math.round(x * 100)}%`;
const list = (items: string[]): string => (items.length === 0 ? "_none_" : items.join("\n"));

export function renderReport(data: ReportData): string {
  const weakest = data.topics
    .filter((t) => t.accuracy !== null)
    .sort((a, b) => a.accuracy! - b.accuracy! || b.attempts - a.attempts || a.id.localeCompare(b.id))
    .slice(0, WEAKEST_LIMIT);
  const leeches = [...data.leeches].sort((a, b) => b.lapses - a.lapses || a.cardId.localeCompare(b.cardId));
  const notes = data.gradingNotes
    .filter((n) => n.score <= WEAK_SCORE_MAX)
    .sort((a, b) => b.day.localeCompare(a.day)) // stable: input order (newest first) is kept within a day
    .slice(0, NOTES_LIMIT);

  const out = [
    "# Clueless weakness report",
    "",
    `Generated ${data.generatedAt} for ${data.user}.`,
    `Last 30 days: ${data.reviews30d} reviews, retention ${data.retention30d === null ? "n/a" : pct(data.retention30d)}.`,
    "",
    "## Weakest topics",
    "_Accuracy = mean score of the last 5 graded attempts; untested topics omitted._",
    "",
    list(
      weakest.map(
        (t) => `- ${pct(t.accuracy!)} — ${oneLine(t.title)} (\`${t.id}\`, ${oneLine(t.domain)}; ${t.attempts} attempt${t.attempts === 1 ? "" : "s"})`,
      ),
    ),
    "",
    "## Flagged cards",
    "_Unresolved flags on live cards._",
    "",
    list(
      data.flags.map(
        (f) => `- \`${f.cardId}\` (${f.createdAt.slice(0, 10)}): ${oneLine(f.front)} — reason: ${oneLine(f.reason)}`,
      ),
    ),
    "",
    "## Leeches",
    "_Suspended cards awaiting a rewrite._",
    "",
    list(leeches.map((l) => `- \`${l.cardId}\` — ${l.lapses} lapses: ${oneLine(l.front)}`)),
    "",
    "## Grading notes (last 30 days)",
    "_Free-answer attempts scored 0-1, newest first._",
    "",
    list(
      notes.map(
        (n) =>
          `- ${n.day} \`${n.questionId}\` (score ${n.score}): ${oneLine(n.prompt)} — ${n.note ? oneLine(n.note, NOTE_MAX) : "(no note)"}`,
      ),
    ),
    "",
    "## Runway",
    `_Unlearned topics left per track (LOW below ${LOW_RUNWAY_BELOW}: author a new batch)._`,
    "",
    list(
      data.runway.map(
        (r) => `- ${r.trackId}: ${r.remainingTopics} topics left${r.remainingTopics < LOW_RUNWAY_BELOW ? " — LOW" : ""}`,
      ),
    ),
    "",
    "## Backup",
    "",
    `- Newest backup: ${backupLine(data.backup)}`,
    "",
  ];
  return out.join("\n");
}

function backupLine(b: ReportData["backup"]): string {
  if (b === null) return "unknown";
  if (typeof b === "string") return b;
  return `study day ${b.studyDay} (${b.rows} rows, written ${b.createdAt})`;
}

/** `lapses` from a serialized FSRS card; plain read (no Date revival needed). 0 when absent/invalid. */
export function lapsesFromFsrsJson(json: string): number {
  try {
    const lapses = (JSON.parse(json) as { lapses?: unknown } | null)?.lapses;
    return typeof lapses === "number" && Number.isFinite(lapses) ? lapses : 0;
  } catch {
    return 0;
  }
}

/** Mirrors getProgress (src/worker/services/progress.ts): reviews30d = all logs; retention over Review-state logs. */
export function reviewStats(logs: { rating: number; revlogJson: string | null }[]): {
  reviews30d: number;
  retention30d: number | null;
} {
  let reviewState = 0;
  let remembered = 0;
  for (const l of logs) {
    if (revlogState(l.revlogJson) !== STATE_REVIEW) continue;
    reviewState += 1;
    if (l.rating !== 1) remembered += 1;
  }
  return { reviews30d: logs.length, retention30d: reviewState === 0 ? null : remembered / reviewState };
}

function revlogState(json: string | null): unknown {
  if (!json) return undefined;
  try {
    return (JSON.parse(json) as { state?: unknown } | null)?.state;
  } catch {
    return undefined;
  }
}
