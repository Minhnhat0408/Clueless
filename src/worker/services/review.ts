import { drizzle } from "drizzle-orm/d1";
import { and, asc, eq, gt, lte, sql } from "drizzle-orm";
import { studyDay } from "../../core/day";
import { applyReview, previewIntervals, reviveCard, rollbackReview, serializeCard, storedDueAt } from "../../core/fsrs";
import { remainingReviewCap } from "../../core/planner";
import type { Rating, ReviewCard } from "../../core/types";
import { cardFlags, cards, cardState, domains, reviewLog, topics } from "../db/schema";
import { domainEnabled, domainVisible } from "./domain-filter";
import { conflict, isUniqueViolation, notFound } from "./errors";
import { getSettings } from "./settings";
import { countReviewsOn, isBusy, reviveAfterStudy } from "./today";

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
    .select({ fsrsJson: cardState.fsrsJson, dueAt: cardState.dueAt, suspended: cardState.suspended })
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
        // nextDueAt is kept so a replay can return the original answer after later reviews; prevDueAt (the
        // due_at column before, which a weakness push may have moved off the FSRS due) so an undo restores it.
        revlogJson: JSON.stringify({ ...(revlog as Record<string, unknown>), nextDueAt, prevDueAt: state.dueAt }),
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
  // This may have been the last card left over from a missed day. The rating is stored either way.
  await reviveAfterStudy(db, userId, now);
  return { nextDueAt };
}

/**
 * POST /api/review/undo: take back one rating. Only the card's latest review can be undone (an older one → 409
 * stale): the card goes back to its FSRS state before that review (ts-fsrs rollback of the stored revlog), its
 * due_at to the column value it had then (`prevDueAt`; reviews from before that field fall back to the
 * rolled-back FSRS due), unsuspended (a suspended card cannot be rated, so it was not suspended before), and
 * the log row is deleted, which also gives back the day's cap and stats. A weakness push that moved due_at
 * after the review is kept: the earlier due wins. Idempotent: an id this user has no review for (already
 * undone, never sent, or another user's) answers ok and changes nothing.
 */
export async function undoReview(db: D1Database, userId: number, clientReviewId: string): Promise<{ ok: true }> {
  const orm = drizzle(db);
  const [log] = await orm
    .select({ id: reviewLog.id, cardId: reviewLog.cardId, revlogJson: reviewLog.revlogJson })
    .from(reviewLog)
    .where(and(eq(reviewLog.userId, userId), eq(reviewLog.clientReviewId, clientReviewId)));
  if (!log) return { ok: true };

  const [later] = await orm
    .select({ id: reviewLog.id })
    .from(reviewLog)
    .where(and(eq(reviewLog.userId, userId), eq(reviewLog.cardId, log.cardId), gt(reviewLog.id, log.id)))
    .limit(1);
  if (later) throw conflict("stale");

  const [state] = await orm
    .select({ fsrsJson: cardState.fsrsJson, dueAt: cardState.dueAt })
    .from(cardState)
    .where(and(eq(cardState.userId, userId), eq(cardState.cardId, log.cardId)));
  if (!state || log.revlogJson == null) throw conflict("stale");

  const { nextDueAt, prevDueAt } = JSON.parse(log.revlogJson) as { nextDueAt?: unknown; prevDueAt?: unknown };
  const card = await rollbackReview(reviveCard(state.fsrsJson), log.revlogJson);
  const restored = typeof prevDueAt === "string" ? prevDueAt : storedDueAt(card);
  // Moved since the review (weakness push): keep whichever due comes first.
  const dueAt = state.dueAt === nextDueAt || restored < state.dueAt ? restored : state.dueAt;

  // Both statements only apply while the card is unchanged since it was read (one transaction): a review or
  // undo racing this one is neither overwritten nor left without its log row.
  const unchanged = and(eq(cardState.userId, userId), eq(cardState.cardId, log.cardId), eq(cardState.fsrsJson, state.fsrsJson));
  const [deleted] = await orm.batch([
    orm
      .delete(reviewLog)
      .where(and(eq(reviewLog.id, log.id), sql`exists (select 1 from ${cardState} where ${unchanged})`))
      .returning({ id: reviewLog.id }),
    orm.update(cardState).set({ fsrsJson: serializeCard(card), dueAt, suspended: 0 }).where(unchanged),
  ]);
  if (deleted.length === 0) {
    // Lost a race: fine if the other side was this same undo, else the card moved on.
    const [still] = await orm.select({ id: reviewLog.id }).from(reviewLog).where(eq(reviewLog.id, log.id));
    if (still) throw conflict("stale");
  }
  return { ok: true };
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
