import { drizzle } from "drizzle-orm/d1";
import { and, asc, eq, lte } from "drizzle-orm";
import { studyDay } from "../../core/day";
import { applyReview, previewIntervals, reviveCard, serializeCard, storedDueAt } from "../../core/fsrs";
import { remainingReviewCap } from "../../core/planner";
import type { Rating, ReviewCard } from "../../core/types";
import { cardFlags, cards, cardState, domains, reviewLog, topics } from "../db/schema";
import { domainEnabled, domainVisible } from "./domain-filter";
import { conflict, isUniqueViolation, notFound } from "./errors";
import { getSettings } from "./settings";
import { countReviewsOn, isBusy } from "./today";

/** FR12: a card whose lapses reach this count is suspended (leech) until its content is rewritten. */
export const LEECH_LAPSES = 6;

export type { ReviewCard } from "../../core/types";

export interface ReviewInput {
  clientReviewId: string;
  cardId: string;
  rating: Rating;
  durationMs: number;
}

export interface ReviewResult {
  nextDueAt: string;
}

/**
 * Live = card and its topic are not retired and its domain is visible to the user (owner-only domains are not,
 * for anyone but the owner). The queue also drops domains the user disabled (`enabledOnly`); submit/flag do not,
 * so a card already served (or queued offline) before a domain was turned off can still be answered or flagged.
 */
const liveCard = (userId: number, enabledOnly = false) =>
  and(eq(cards.retired, 0), eq(topics.retired, 0), enabledOnly ? domainEnabled(userId) : domainVisible(userId));

/**
 * GET /api/review/queue: due, non-suspended, live cards of this user, oldest due first, limited by
 * `limit` and by what is left of today's review cap (busy days cap the whole day, FR14).
 */
export async function getReviewQueue(db: D1Database, userId: number, now: Date, limit: number): Promise<ReviewCard[]> {
  const today = studyDay(now);
  const [settings, busy, done] = await Promise.all([
    getSettings(db, userId),
    isBusy(db, userId, today),
    countReviewsOn(db, userId, today),
  ]);
  const n = Math.min(limit, remainingReviewCap(settings, busy, done));
  if (n <= 0) return [];

  const rows = await drizzle(db)
    .select({
      cardId: cardState.cardId,
      fsrsJson: cardState.fsrsJson,
      kind: cards.kind,
      front: cards.front,
      back: cards.back,
      extra: cards.extra,
      topicId: topics.id,
      topicTitle: topics.title,
      domainName: domains.name,
    })
    .from(cardState)
    .innerJoin(cards, eq(cards.id, cardState.cardId))
    .innerJoin(topics, eq(topics.id, cards.topicId))
    .innerJoin(domains, eq(domains.id, topics.domainId))
    .where(
      and(
        eq(cardState.userId, userId),
        eq(cardState.suspended, 0),
        lte(cardState.dueAt, now.toISOString()),
        liveCard(userId, true),
      ),
    )
    .orderBy(asc(cardState.dueAt), asc(cardState.cardId))
    .limit(n);

  return Promise.all(
    rows.map(async ({ fsrsJson, extra, ...r }) => ({
      ...r,
      ...(extra == null ? {} : { extra }),
      intervals: await previewIntervals(reviveCard(fsrsJson), now),
    })),
  );
}

/** The stored result of this user's review with that client id, if any. */
async function findOwnReview(db: D1Database, userId: number, clientReviewId: string): Promise<ReviewResult | null> {
  const [row] = await drizzle(db)
    .select({ revlogJson: reviewLog.revlogJson })
    .from(reviewLog)
    .where(and(eq(reviewLog.userId, userId), eq(reviewLog.clientReviewId, clientReviewId)));
  if (!row) return null;
  const { nextDueAt } = JSON.parse(row.revlogJson ?? "{}") as { nextDueAt?: unknown };
  if (typeof nextDueAt !== "string") throw new Error(`review_log ${clientReviewId} has no nextDueAt`);
  return { nextDueAt };
}

/**
 * POST /api/review (FR4). Idempotent on `clientReviewId`: a replay returns the first result without
 * touching state, even if the card has since been suspended or reviewed again. The log insert and
 * state update run in one batch (one transaction); the UNIQUE client id makes a concurrent duplicate
 * fail atomically, after which the winner's stored result is returned. A client id owned by another
 * user → 409 conflict. Not limited by the daily cap (the cap only shapes the queue).
 */
export async function submitReview(
  db: D1Database,
  userId: number,
  input: ReviewInput,
  now: Date,
): Promise<ReviewResult> {
  const prior = await findOwnReview(db, userId, input.clientReviewId);
  if (prior) return prior;

  const orm = drizzle(db);
  const [state] = await orm
    .select({ fsrsJson: cardState.fsrsJson, suspended: cardState.suspended })
    .from(cardState)
    .innerJoin(cards, eq(cards.id, cardState.cardId))
    .innerJoin(topics, eq(topics.id, cards.topicId))
    .where(and(eq(cardState.userId, userId), eq(cardState.cardId, input.cardId), liveCard(userId)));
  if (!state) throw notFound("card");
  if (state.suspended) throw conflict("suspended");

  const { card, revlog } = await applyReview(reviveCard(state.fsrsJson), input.rating, now);
  // The due_at column (and the answer) use the study-day-rounded due; fsrs_json keeps the exact one.
  const nextDueAt = storedDueAt(card);
  try {
    // Insert first: a duplicate client id aborts the batch before the state update.
    await orm.batch([
      orm.insert(reviewLog).values({
        userId,
        clientReviewId: input.clientReviewId,
        cardId: input.cardId,
        rating: input.rating,
        reviewedAt: now.toISOString(),
        studyDay: studyDay(now),
        durationMs: input.durationMs,
        // nextDueAt is kept so a replay can return the original answer after later reviews.
        revlogJson: JSON.stringify({ ...(revlog as Record<string, unknown>), nextDueAt }),
      }),
      orm
        .update(cardState)
        .set({
          fsrsJson: serializeCard(card),
          dueAt: nextDueAt,
          suspended: card.lapses >= LEECH_LAPSES ? 1 : 0,
        })
        .where(and(eq(cardState.userId, userId), eq(cardState.cardId, input.cardId))),
    ]);
  } catch (err) {
    if (!isUniqueViolation(err)) throw err;
    const raced = await findOwnReview(db, userId, input.clientReviewId);
    if (raced) return raced;
    throw conflict("conflict");
  }
  return { nextDueAt };
}

/** POST /api/cards/:id/flag (FR12). Any live card can be flagged, introduced or not. */
export async function flagCard(db: D1Database, userId: number, cardId: string, reason: string, now: Date) {
  const orm = drizzle(db);
  const [card] = await orm
    .select({ id: cards.id })
    .from(cards)
    .innerJoin(topics, eq(topics.id, cards.topicId))
    .where(and(eq(cards.id, cardId), liveCard(userId)));
  if (!card) throw notFound("card");
  await orm.insert(cardFlags).values({ userId, cardId, reason, createdAt: now.toISOString() });
}
