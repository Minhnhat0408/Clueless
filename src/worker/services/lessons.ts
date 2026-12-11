import { drizzle } from "drizzle-orm/d1";
import { and, asc, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { studyDay } from "../../core/day";
import { newState, serializeCard } from "../../core/fsrs";
import type { CompleteResult, TopicDetail, TopicProgress } from "../../core/types";
import { cards, cardState, domains, topicProgress, topics, tracks } from "../db/schema";
import { badRequest, notFound } from "./errors";
import { getSettings } from "./settings";

/** A live (non-retired, in a live domain and track) topic, or 404. */
async function loadTopic(db: D1Database, topicId: string) {
  const [row] = await drizzle(db)
    .select({
      id: topics.id,
      title: topics.title,
      domainName: domains.name,
      trackId: domains.trackId,
      roadmapUrl: topics.roadmapUrl,
      sourcesJson: topics.sourcesJson,
      lessonMd: topics.lessonMd,
      preQuestionsJson: topics.preQuestionsJson,
    })
    .from(topics)
    .innerJoin(domains, and(eq(domains.id, topics.domainId), eq(domains.retired, 0)))
    .innerJoin(tracks, and(eq(tracks.id, domains.trackId), eq(tracks.retired, 0)))
    .where(and(eq(topics.id, topicId), eq(topics.retired, 0)));
  if (!row) throw notFound("topic");
  return row;
}

async function loadProgress(db: D1Database, userId: number, topicId: string): Promise<TopicProgress | null> {
  const [row] = await drizzle(db)
    .select()
    .from(topicProgress)
    .where(and(eq(topicProgress.userId, userId), eq(topicProgress.topicId, topicId)));
  if (!row) return null;
  return {
    startedAt: row.startedAt,
    completedAt: row.completedAt,
    completedDay: row.completedDay,
    preAnswers: row.preAnswersJson == null ? null : (JSON.parse(row.preAnswersJson) as string[]),
  };
}

/** Lesson body is withheld until the user has answered the pre-questions (FR3, anti-peek). */
export async function getTopic(db: D1Database, userId: number, topicId: string): Promise<TopicDetail> {
  const t = await loadTopic(db, topicId);
  const progress = await loadProgress(db, userId, topicId);
  return {
    topic: {
      id: t.id,
      title: t.title,
      domainName: t.domainName,
      trackId: t.trackId,
      roadmapUrl: t.roadmapUrl,
      sources: JSON.parse(t.sourcesJson) as string[],
    },
    lessonMd: progress?.startedAt ? t.lessonMd : null,
    preQuestions: JSON.parse(t.preQuestionsJson) as string[],
    progress,
  };
}

/** Idempotent: keeps the first `started_at`; stores answers only if none were stored before. */
export async function startTopic(
  db: D1Database,
  userId: number,
  topicId: string,
  preAnswers: string[],
  now: Date,
): Promise<TopicDetail> {
  await loadTopic(db, topicId);
  await drizzle(db)
    .insert(topicProgress)
    .values({ userId, topicId, startedAt: now.toISOString(), preAnswersJson: JSON.stringify(preAnswers) })
    .onConflictDoUpdate({
      target: [topicProgress.userId, topicProgress.topicId],
      set: {
        startedAt: sql`coalesce(${topicProgress.startedAt}, excluded.started_at)`,
        preAnswersJson: sql`coalesce(nullif(${topicProgress.preAnswersJson}, '[]'), excluded.pre_answers_json)`,
      },
    });
  return getTopic(db, userId, topicId);
}

/**
 * Marks the topic completed (once) and introduces new cards under today's cap.
 * Repeat calls return `{ introduced: 0, queued }` without touching anything.
 */
export async function completeTopic(
  db: D1Database,
  userId: number,
  topicId: string,
  now: Date,
): Promise<CompleteResult> {
  await loadTopic(db, topicId);
  const progress = await loadProgress(db, userId, topicId);
  if (!progress?.startedAt) throw badRequest("lesson not started");

  const res = await db
    .prepare(
      "UPDATE topic_progress SET completed_at = ?, completed_day = ? WHERE user_id = ? AND topic_id = ? AND completed_at IS NULL",
    )
    .bind(now.toISOString(), studyDay(now), userId, topicId)
    .run();
  const introduced = res.meta.changes > 0 ? await introduceNewCards(db, userId, now) : 0;
  return { introduced, queued: await countPendingNewCards(db, userId, topicId) };
}

// Pending = cards of the user's completed topics with no card_state row for this user (not retired).
// `user_id` sits in the LEFT JOIN condition: another user's card_state must not hide this user's cards.
const completedJoin = (userId: number) =>
  and(eq(topicProgress.topicId, cards.topicId), eq(topicProgress.userId, userId), isNotNull(topicProgress.completedAt));
const stateJoin = (userId: number) => and(eq(cardState.cardId, cards.id), eq(cardState.userId, userId));
const pendingWhere = (topicId?: string) =>
  and(isNull(cardState.cardId), eq(cards.retired, 0), topicId === undefined ? undefined : eq(cards.topicId, topicId));

export async function countPendingNewCards(db: D1Database, userId: number, topicId?: string): Promise<number> {
  const [row] = await drizzle(db)
    .select({ n: count() })
    .from(cards)
    .innerJoin(topicProgress, completedJoin(userId))
    .leftJoin(cardState, stateJoin(userId))
    .where(pendingWhere(topicId));
  return row?.n ?? 0;
}

const INSERT_CARD_STATE =
  "INSERT OR IGNORE INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day) VALUES (?, ?, ?, ?, ?)";

/**
 * Tops up today's new cards: up to `newCardsPerDay` minus cards already introduced this study day,
 * oldest completed topic first, then card id. Returns how many card_state rows were created.
 * One 5-param statement per card, all in one batch; INSERT OR IGNORE makes concurrent calls safe
 * against duplicates (a concurrent call could still overshoot the cap by a few cards — acceptable).
 */
export async function introduceNewCards(db: D1Database, userId: number, now: Date): Promise<number> {
  const today = studyDay(now);
  const { newCardsPerDay } = await getSettings(db, userId);
  const orm = drizzle(db);
  const [done] = await orm
    .select({ n: count() })
    .from(cardState)
    .where(and(eq(cardState.userId, userId), eq(cardState.introducedDay, today)));
  const cap = newCardsPerDay - (done?.n ?? 0);
  if (cap <= 0) return 0;

  const pending = await orm
    .select({ id: cards.id })
    .from(cards)
    .innerJoin(topicProgress, completedJoin(userId))
    .leftJoin(cardState, stateJoin(userId))
    .where(pendingWhere())
    .orderBy(asc(topicProgress.completedAt), asc(cards.topicId), asc(cards.id))
    .limit(cap);
  if (pending.length === 0) return 0;

  const dueAt = now.toISOString();
  const stmts = await Promise.all(
    pending.map(async ({ id }) =>
      db.prepare(INSERT_CARD_STATE).bind(userId, id, serializeCard(await newState(id, now)), dueAt, today),
    ),
  );
  const results = await db.batch(stmts);
  return results.reduce((sum, r) => sum + r.meta.changes, 0);
}
