/**
 * Pure helpers for the review page (no DOM, no React): the node test project imports them.
 */
import type { Rating, ReviewCard } from "../../core/types";
import { ApiError, AuthExpiredError } from "../api";

export const RATINGS: readonly { rating: Rating; label: string }[] = [
  { rating: 1, label: "Quên" },
  { rating: 2, label: "Khó" },
  { rating: 3, label: "Được" },
  { rating: 4, label: "Dễ" },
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
 * Cards from a (re)fetch that this session has not seen yet. A card rated or skipped this session may still
 * come back from a fetch that started before its POST landed, so every card id ever queued is excluded.
 * Marks the returned ids as seen.
 */
export function takeFresh(cards: ReviewCard[], seen: Set<string>): ReviewCard[] {
  const fresh: ReviewCard[] = [];
  for (const c of cards) {
    if (seen.has(c.cardId)) continue;
    seen.add(c.cardId);
    fresh.push(c);
  }
  return fresh;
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
