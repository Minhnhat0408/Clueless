/**
 * Pure helpers for the review page (no DOM, no React): the node test project imports them.
 */
import type { Rating, ReviewCard } from "../../core/types";
import { ApiError, AuthExpiredError } from "../api";

export const RATINGS: readonly { rating: Rating; label: string }[] = [
  { rating: 1, label: "Again" },
  { rating: 2, label: "Hard" },
  { rating: 3, label: "Good" },
  { rating: 4, label: "Easy" },
];

/** Server limit for `durationMs` (POST /api/review). */
export const MAX_DURATION_MS = 3_600_000;

export function capDuration(ms: number): number {
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.min(MAX_DURATION_MS, Math.round(ms));
}

/** Keyboard digit → rating. */
export function keyRating(key: string): Rating | null {
  return key === "1" || key === "2" || key === "3" || key === "4" ? (Number(key) as Rating) : null;
}

/** Refetch the queue when fewer than this many cards are left locally. */
export const REFILL_BELOW = 5;

/** Horizontal swipe distance (px) that rates the card: left = Again, right = Good. */
export const SWIPE_RATE_PX = 80;
/** Movement (px) before a gesture is locked to one axis. */
export const SWIPE_LOCK_PX = 10;

/** Once the pointer moved far enough, lock the gesture: mostly vertical gestures are left to scrolling. */
export function lockAxis(dx: number, dy: number): "x" | "y" | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_LOCK_PX) return null;
  return Math.abs(dx) > Math.abs(dy) ? "x" : "y";
}

export function swipeRating(dx: number): Rating | null {
  if (dx <= -SWIPE_RATE_PX) return 1;
  if (dx >= SWIPE_RATE_PX) return 3;
  return null;
}

/**
 * What this session already did with each card, so a (re)fetch can be merged safely.
 * - A card still on the local queue (or with its POST in flight) is never added twice.
 * - A rated card comes back only once its returned `nextDueAt` has passed (an Again card returns in-session);
 *   until then it is excluded, which also drops a stale copy from a fetch that raced the POST.
 * - A skipped card (404 / leech) never comes back this session.
 */
export interface SessionCards {
  queued: Set<string>;
  /** cardId → nextDueAt (epoch ms) returned by POST /api/review. */
  rated: Map<string, number>;
  skipped: Set<string>;
}

export function newSession(): SessionCards {
  return { queued: new Set(), rated: new Map(), skipped: new Set() };
}

/** Cards of a fetch to append to the local queue (marks them queued, forgets their rated entry). */
export function acceptFetched(cards: ReviewCard[], s: SessionCards, now: number): ReviewCard[] {
  const fresh: ReviewCard[] = [];
  for (const c of cards) {
    if (s.queued.has(c.cardId) || s.skipped.has(c.cardId)) continue;
    const due = s.rated.get(c.cardId);
    if (due !== undefined && due > now) continue;
    s.rated.delete(c.cardId);
    s.queued.add(c.cardId);
    fresh.push(c);
  }
  return fresh;
}

/**
 * An undone rating: the card goes back to the front of the local queue (any copy a refill brought back, e.g. of
 * an Again card, is dropped) and is queued again, so later fetches do not add it twice.
 */
export function unrate(s: SessionCards, card: ReviewCard, queue: readonly ReviewCard[]): { cards: ReviewCard[]; removed: boolean } {
  s.rated.delete(card.cardId);
  s.queued.add(card.cardId);
  const rest = queue.filter((c) => c.cardId !== card.cardId);
  return { cards: [card, ...rest], removed: rest.length < queue.length };
}

/** Keyboard: U (any case) undoes the last rating. Never while typing in the answer box (the page checks that). */
export function isUndoKey(key: string): boolean {
  return key === "u" || key === "U";
}

/** A wait for a rated card further out than this ends the session instead (e.g. Hard → 14h). */
export const WAIT_HORIZON_MS = 30 * 60_000;
/** Refetch this long after the earliest due time (server/client clocks differ a little). */
export const WAKE_BUFFER_MS = 2_000;
/** Never refetch more often than this while waiting. */
export const WAKE_MIN_MS = 15_000;
/** A rated card that was due this long before a fetch started and was not returned is given up on (cap hit,
 * suspended, retired, or clock skew). */
export const DROP_GRACE_MS = 2 * 60_000;

/** After a fetch that started at `fetchStartedAt`: forget rated cards the server should have returned but did not. */
export function dropUnreturned(s: SessionCards, returned: ReadonlySet<string>, fetchStartedAt: number): void {
  for (const [id, due] of s.rated) {
    if (due <= fetchStartedAt - DROP_GRACE_MS && !returned.has(id)) s.rated.delete(id);
  }
}

/** When to refetch for rated cards coming due soon, or null when none is due within the horizon. */
export function nextWake(s: SessionCards, now: number): number | null {
  let earliest = Infinity;
  for (const due of s.rated.values()) earliest = Math.min(earliest, due);
  if (earliest - now > WAIT_HORIZON_MS) return null;
  return Math.max(earliest + WAKE_BUFFER_MS, now + WAKE_MIN_MS);
}

/** Whole minutes until `at`, at least 1 (for "come back in ~N min"). */
export function minutesUntil(at: number, now: number): number {
  return Math.max(1, Math.ceil((at - now) / 60_000));
}

export type ReviewFailure =
  /** Session expired: the ReloginBanner handles it; keep the card. */
  | "auth"
  /** 404: card has no state or was retired → skip. */
  | "gone"
  /** 409 suspended: became a leech → skip. */
  | "suspended"
  /** 409 conflict: client id clash → new id, keep the card. */
  | "conflict"
  /** Network or server error: keep the card, offer a retry with the same client id. */
  | "retry"
  /** Anything else (e.g. 400): keep the card, show the message. */
  | "error";

export function classifyReviewError(e: unknown): ReviewFailure {
  if (e instanceof AuthExpiredError) return "auth";
  if (!(e instanceof ApiError)) return "retry";
  if (e.status === 404) return "gone";
  if (e.status === 409) return e.message === "suspended" ? "suspended" : "conflict";
  if (e.status === 0 || e.status >= 500) return "retry";
  return "error";
}
