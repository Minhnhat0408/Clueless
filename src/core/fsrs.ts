import { DefaultScheduler } from "ts-fsrs";
import { dayStartUtc, studyDay } from "./day";
import type { FsrsCard, Rating, Scheduler, Score } from "./types";

let schedulerPromise: Promise<Scheduler> | undefined;

export function getScheduler(): Promise<Scheduler> {
  schedulerPromise ??= DefaultScheduler();
  return schedulerPromise;
}

export async function newState(cardId: string, now: Date): Promise<FsrsCard> {
  const s = await getScheduler();
  return s.newCard({ now, cardId }) as unknown as FsrsCard;
}

export async function applyReview(
  card: FsrsCard,
  rating: Rating,
  now: Date,
): Promise<{ card: FsrsCard; revlog: unknown }> {
  const s = await getScheduler();
  const { card: next, revlog } = s.review({ card: card as never, grade: rating, now });
  return { card: next as unknown as FsrsCard, revlog };
}

export function formatInterval(ms: number): string {
  const MIN = 60_000;
  const H = 60 * MIN;
  const D = 24 * H;
  if (ms < H) return `${Math.max(0, Math.round(ms / MIN))}m`;
  if (ms < D) return `${Math.round(ms / H)}h`;
  if (ms < 30 * D) return `${Math.max(1, Math.round(ms / D))}d`;
  if (ms < 365 * D) return `${(ms / (30 * D)).toFixed(1)}mo`;
  return `${(ms / (365 * D)).toFixed(1)}y`;
}

export async function previewIntervals(
  card: FsrsCard,
  now: Date,
): Promise<Record<Rating, string>> {
  const s = await getScheduler();
  const out = {} as Record<Rating, string>;
  for (const item of s.preview({ card: card as never, now })) {
    out[item.grade as Rating] = formatInterval((item.card.dueAt as Date).getTime() - now.getTime());
  }
  return out;
}

/**
 * The `due_at` column value for a scheduled card. Day-scale intervals (scheduledDays >= 1) become due at the
 * START of their due study day (04:00 JST): a 4.78-day interval is due that whole day, not from mid-afternoon,
 * so the review shows up in the morning queue/reminder of the day FSRS meant. Sub-day learning steps keep the
 * exact instant so an in-session Again comes back after its minutes. fsrs_json always keeps the exact due.
 */
export function storedDueAt(card: Pick<FsrsCard, "dueAt" | "scheduledDays">): string {
  return card.scheduledDays >= 1 ? dayStartUtc(studyDay(card.dueAt)).toISOString() : card.dueAt.toISOString();
}

export function serializeCard(c: FsrsCard): string {
  return JSON.stringify(c);
}

/** JSON.parse leaves dueAt / lastReviewAt as strings, which ts-fsrs rejects. */
export function reviveCard(json: string): FsrsCard {
  const raw = JSON.parse(json) as Record<string, unknown>;
  return {
    ...raw,
    dueAt: new Date(raw.dueAt as string),
    lastReviewAt: raw.lastReviewAt == null ? null : new Date(raw.lastReviewAt as string),
  } as FsrsCard;
}

/** Date fields of a stored ts-fsrs revlog (JSON keeps them as strings; rollback rejects strings). */
const REVLOG_DATES = ["dueAt", "lastReviewAt", "reviewTime"] as const;

/**
 * Undo one review: the card as it was before the review that produced `card`, rebuilt from that review's
 * stored `revlog_json` (the review service adds `nextDueAt` / `prevDueAt` to it; those are not ts-fsrs fields).
 */
export async function rollbackReview(card: FsrsCard, revlogJson: string): Promise<FsrsCard> {
  const { nextDueAt: _next, prevDueAt: _prev, ...revlog } = JSON.parse(revlogJson) as Record<string, unknown>;
  for (const k of REVLOG_DATES) {
    if (typeof revlog[k] === "string") revlog[k] = new Date(revlog[k]);
  }
  const s = await getScheduler();
  return s.rollback({ card: card as never, revlog: revlog as never }) as unknown as FsrsCard;
}

export function scoreToRating(score: Score): Rating {
  return (score + 1) as Rating;
}
