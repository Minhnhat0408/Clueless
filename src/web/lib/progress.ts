/**
 * Pure helpers for the Progress page (no DOM, no React): the node test project imports them.
 * Study days are `YYYY-MM-DD` strings (JST, 04:00 rollover); all calendar math is done in UTC on those
 * strings, so the viewer's time zone never shifts a cell. Weeks start on Monday.
 */
import { addDays } from "../../core/day";
import type { HeatmapDay } from "../../core/types";

export const HEATMAP_WEEKS = 26;
/** Columns a month label needs so it does not overlap the next one. */
const MIN_LABEL_GAP = 3;

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function monthLabel(day: string): string {
  return MONTHS[Number(day.slice(5, 7)) - 1]!;
}

/** Review-count bucket: 0 = none, 1 = 1–20, 2 = 21–60, 3 = more than 60. */
export type HeatLevel = 0 | 1 | 2 | 3;

export const HEAT_LEGEND: readonly { level: HeatLevel; label: string }[] = [
  { level: 0, label: "0" },
  { level: 1, label: "1–20" },
  { level: 2, label: "21–60" },
  { level: 3, label: "> 60" },
];

export function heatLevel(reviews: number): HeatLevel {
  if (reviews <= 0) return 0;
  if (reviews <= 20) return 1;
  if (reviews <= 60) return 2;
  return 3;
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayMon0(day: string): number {
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

export function isWeekend(day: string): boolean {
  return weekdayMon0(day) >= 5;
}

/** Monday of the week containing `day`. */
export function mondayOf(day: string): string {
  return addDays(day, -weekdayMon0(day));
}

/**
 * - `active`: at least one review or test answer
 * - `rest`: Saturday/Sunday without activity (a planned day off, not a missed day)
 * - `empty`: weekday without activity (or today, not studied yet)
 * - `future`: after today (the rest of the current week)
 */
export type CellKind = "active" | "rest" | "empty" | "future";

export interface HeatCell {
  day: string;
  /** Column (week, oldest first) and row (0 = Monday). */
  col: number;
  row: number;
  reviews: number;
  tests: number;
  correct: number;
  level: HeatLevel;
  kind: CellKind;
  /** Active with test answers but no reviews: drawn differently so it never reads as a missed day. */
  testOnly: boolean;
  isToday: boolean;
}

export interface HeatGrid {
  /** `weeks` columns × 7 rows, column-major: `cells[col * 7 + row]`. */
  cells: HeatCell[];
  weeks: number;
  /** Columns whose week contains the 1st of a month (plus column 0 when there is room), labelled `T<month>`. */
  monthLabels: { col: number; label: string }[];
  activeDays: number;
}

/** Lays the server's active days onto a Monday-aligned `weeks`-column grid ending with today's week. */
export function buildHeatGrid(days: readonly HeatmapDay[], today: string, weeks = HEATMAP_WEEKS): HeatGrid {
  const byDay = new Map(days.map((d) => [d.day, d]));
  const start = addDays(mondayOf(today), -(weeks - 1) * 7);
  const cells: HeatCell[] = [];
  const monthLabels: { col: number; label: string }[] = [];
  let activeDays = 0;
  for (let col = 0; col < weeks; col++) {
    for (let row = 0; row < 7; row++) {
      const day = addDays(start, col * 7 + row);
      const d = byDay.get(day);
      const reviews = d?.reviews ?? 0;
      const tests = d?.tests ?? 0;
      const correct = d?.correct ?? 0;
      const future = day > today;
      const active = !future && (reviews > 0 || tests > 0);
      if (active) activeDays++;
      const kind: CellKind = future ? "future" : active ? "active" : row >= 5 ? "rest" : "empty";
      const testOnly = active && reviews === 0;
      cells.push({ day, col, row, reviews, tests, correct, level: heatLevel(reviews), kind, testOnly, isToday: day === today });
      if (day.endsWith("-01")) monthLabels.push({ col, label: monthLabel(day) });
    }
  }
  // Label the first column too, unless a month label follows too closely to fit beside it.
  if (monthLabels.length === 0 || monthLabels[0]!.col >= MIN_LABEL_GAP) monthLabels.unshift({ col: 0, label: monthLabel(start) });
  return { cells, weeks, monthLabels, activeDays };
}

const WEEKDAY = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** "Wed, 3 Dec 2026" (day first, en-GB style) */
export function formatDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${WEEKDAY[weekdayMon0(day)]}, ${d} ${MONTHS[m! - 1]} ${y}`;
}

/** One-line detail for a cell (popover / aria-label). */
export function describeCell(c: HeatCell): string {
  const date = formatDay(c.day);
  if (c.kind === "future") return `${date}: not yet`;
  if (c.kind === "rest") return `${date}: weekend off`;
  if (c.kind === "empty") return `${date}: ${c.isToday ? "nothing studied yet today" : "no study"}`;
  const parts = [`${c.reviews} ${c.reviews === 1 ? "card" : "cards"} reviewed`];
  if (c.tests > 0) parts.push(`${c.tests} test ${c.tests === 1 ? "question" : "questions"} (${c.correct} right)`);
  return `${date}: ${parts.join(", ")}`;
}

// ---------------------------------------------------------------------------
// Mastery grid (FR18)
// ---------------------------------------------------------------------------

/** 4 = ≥ 90 %, 3 = 70–89 %, 2 = 50–69 %, 1 = < 50 %, "none" = never graded. */
export type MasteryLevel = 1 | 2 | 3 | 4 | "none";

export const MASTERY_LEGEND: readonly { level: MasteryLevel; label: string }[] = [
  { level: 4, label: "≥ 90%" },
  { level: 3, label: "70–89%" },
  { level: 2, label: "50–69%" },
  { level: 1, label: "< 50%" },
  { level: "none", label: "Not studied" },
];

const EPS = 1e-9;

export function masteryLevel(accuracy: number | null): MasteryLevel {
  if (accuracy === null || !Number.isFinite(accuracy)) return "none";
  if (accuracy >= 0.9 - EPS) return 4;
  if (accuracy >= 0.7 - EPS) return 3;
  if (accuracy >= 0.5 - EPS) return 2;
  return 1;
}

/** Whole percent, e.g. 0.888… → 89. */
export function percent(x: number): number {
  return Math.round(x * 100);
}
