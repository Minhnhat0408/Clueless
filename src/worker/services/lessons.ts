import { drizzle } from "drizzle-orm/d1";
import { and, asc, count, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { studyDay } from "../../core/day";
import { newState, serializeCard } from "../../core/fsrs";
import type { CompleteResult, TopicDetail, TopicProgress } from "../../core/types";
import { cards, cardState, domains, topicProgress, topics, tracks } from "../db/schema";
import { domainEnabled, domainRowVisible } from "./domain-filter";
import { badRequest, notFound } from "./errors";
import { isBusy } from "./days";
import { backlinksQuery } from "./library";
import { getSettings } from "./settings";

/** A live (non-retired, in a live domain and track visible to the user), written (not planned) topic, or 404. */
async function loadTopic(db: D1Database, userId: number, topicId: string) {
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
    .where(and(eq(topics.id, topicId), eq(topics.retired, 0), eq(topics.planned, 0), domainRowVisible(userId)));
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
    postAnswers: row.postAnswersJson == null ? null : (JSON.parse(row.postAnswersJson) as string[]),
  };
}

/** Lesson body is withheld until the user has answered the pre-questions (FR3, anti-peek). */
export async function getTopic(db: D1Database, userId: number, topicId: string): Promise<TopicDetail> {
  const t = await loadTopic(db, userId, topicId);
  const [progress, backlinks] = await Promise.all([
    loadProgress(db, userId, topicId),
    backlinksQuery(drizzle(db), userId, topicId),
  ]);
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
    backlinks,
  };
}

/**
 * Requires exactly one non-empty (trimmed) answer per pre-question, else 400 `pre_answers_required`
 * (FR3: the lesson body only unlocks after a real attempt). Idempotent: the first `started_at` and
 * the first answers are kept.
 */
export async function startTopic(
  db: D1Database,
  userId: number,
  topicId: string,
  preAnswers: string[],
  now: Date,
): Promise<TopicDetail> {
  const t = await loadTopic(db, userId, topicId);
  const questions = JSON.parse(t.preQuestionsJson) as string[];
  const answers = preAnswers.map((a) => a.trim());
  if (answers.length !== questions.length || answers.some((a) => a === "")) throw badRequest("pre_answers_required");
  await drizzle(db)
    .insert(topicProgress)
    .values({ userId, topicId, startedAt: now.toISOString(), preAnswersJson: JSON.stringify(answers) })
    .onConflictDoUpdate({
      target: [topicProgress.userId, topicProgress.topicId],
      set: {
        startedAt: sql`coalesce(${topicProgress.startedAt}, excluded.started_at)`,
        preAnswersJson: sql`coalesce(${topicProgress.preAnswersJson}, excluded.pre_answers_json)`,
      },
    });
  return getTopic(db, userId, topicId);
}

/**
 * Saves the pre-questions answered again after reading (overwrites any earlier save). The lesson must be started
 * (400 `lesson not started`); one answer per pre-question, at least one non-empty (else 400 `answers_required`).
 * The first answers are never touched.
 */
export async function saveReanswers(db: D1Database, userId: number, topicId: string, answers: string[]): Promise<TopicDetail> {
  const t = await loadTopic(db, userId, topicId);
  const progress = await loadProgress(db, userId, topicId);
  if (!progress?.startedAt) throw badRequest("lesson not started");
  const count = (JSON.parse(t.preQuestionsJson) as string[]).length;
  const trimmed = answers.map((a) => a.trim());
  if (trimmed.length !== count || trimmed.every((a) => a === "")) throw badRequest("answers_required");
  await drizzle(db)
    .update(topicProgress)
    .set({ postAnswersJson: JSON.stringify(trimmed) })
    .where(and(eq(topicProgress.userId, userId), eq(topicProgress.topicId, topicId)));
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
  await loadTopic(db, userId, topicId);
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
// Cards of a domain the user disabled are neither pending nor introduced (they wait until it is re-enabled).
const pendingWhere = (userId: number, topicId?: string) =>
  and(
    isNull(cardState.cardId),
    eq(cards.retired, 0),
    domainEnabled(userId),
    topicId === undefined ? undefined : eq(cards.topicId, topicId),
  );

type Db = ReturnType<typeof drizzle>;

/** Cards of completed topics not yet introduced (unexecuted `{ n }` count query). */
export function pendingNewCardsQuery(orm: Db, userId: number, topicId?: string) {
  return orm
    .select({ n: count() })
    .from(cards)
    .innerJoin(topics, eq(topics.id, cards.topicId))
    .innerJoin(topicProgress, completedJoin(userId))
    .leftJoin(cardState, stateJoin(userId))
    .where(pendingWhere(userId, topicId));
}

/** Cards introduced on study day `day` (unexecuted `{ n }` count query). */
export function introducedOnQuery(orm: Db, userId: number, day: string) {
  return orm
    .select({ n: count() })
    .from(cardState)
    .where(and(eq(cardState.userId, userId), eq(cardState.introducedDay, day)));
}

export async function countPendingNewCards(db: D1Database, userId: number, topicId?: string): Promise<number> {
  const [row] = await pendingNewCardsQuery(drizzle(db), userId, topicId);
  return row?.n ?? 0;
}

// Each row is inserted only while today's introduced count is still under the cap. A D1 batch runs as
// one transaction and writes are serialized, so the guard sees every row committed before it (including
// a concurrent request's) and the daily cap can never be exceeded. OR IGNORE skips duplicate cards.
const INSERT_CARD_STATE_UNDER_CAP = `INSERT OR IGNORE INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day)
  SELECT ?, ?, ?, ?, ?
  WHERE (SELECT count(*) FROM card_state WHERE user_id = ? AND introduced_day = ?) < ?`;

/**
 * Tops up today's new cards: up to `newCardsPerDay` minus cards already introduced this study day,
 * oldest completed topic first, then card id. None on a busy day (FR14). Returns how many card_state
 * rows were created. One 8-param statement per card, all in one batch (see INSERT_CARD_STATE_UNDER_CAP).
 */
export async function introduceNewCards(db: D1Database, userId: number, now: Date): Promise<number> {
  const today = studyDay(now);
  if (await isBusy(db, userId, today)) return 0;
  const { newCardsPerDay } = await getSettings(db, userId);
  const orm = drizzle(db);
  const [done] = await introducedOnQuery(orm, userId, today);
  const cap = newCardsPerDay - (done?.n ?? 0);
  if (cap <= 0) return 0;

  const pending = await orm
    .select({ id: cards.id })
    .from(cards)
    .innerJoin(topics, eq(topics.id, cards.topicId))
    .innerJoin(topicProgress, completedJoin(userId))
    .leftJoin(cardState, stateJoin(userId))
    .where(pendingWhere(userId))
    .orderBy(asc(topicProgress.completedAt), asc(cards.topicId), asc(cards.id))
    .limit(cap);
  if (pending.length === 0) return 0;

  const dueAt = now.toISOString();
  const stmts = await Promise.all(
    pending.map(async ({ id }) =>
      db
        .prepare(INSERT_CARD_STATE_UNDER_CAP)
        .bind(userId, id, serializeCard(await newState(id, now)), dueAt, today, userId, today, newCardsPerDay),
    ),
  );
  const results = await db.batch(stmts);
  return results.reduce((sum, r) => sum + r.meta.changes, 0);
}
