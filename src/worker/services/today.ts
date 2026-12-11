import { drizzle } from "drizzle-orm/d1";
import { and, asc, count, countDistinct, eq, isNull, lte } from "drizzle-orm";
import { studyDay } from "../../core/day";
import { planToday } from "../../core/planner";
import { computeStreak } from "../../core/streak";
import type { TodayPlan, TopicSummary, TrackPlanInput } from "../../core/types";
import { cards, cardState, dayFlags, domains, reviewLog, topicProgress, topics, tracks } from "../db/schema";
import { isBusy } from "./days";
import { countPendingNewCards, introduceNewCards } from "./lessons";
import { getSettings } from "./settings";
import { countTestRemaining } from "./tests";

export { isBusy };

/** GET /api/today: tops up new cards first (none on a busy day), then gathers counts and plans. */
export async function getToday(db: D1Database, userId: number, now: Date): Promise<TodayPlan> {
  await introduceNewCards(db, userId, now);
  const today = studyDay(now);
  const [settings, dueCount, pendingNewCards, busy, reviewsDoneToday, trackPlans, testRemaining, streak] =
    await Promise.all([
      getSettings(db, userId),
      countDue(db, userId, now),
      countPendingNewCards(db, userId),
      isBusy(db, userId, today),
      countReviewsOn(db, userId, today),
      loadTracks(db, userId, today),
      countTestRemaining(db, userId, now),
      loadStreak(db, userId, today),
    ]);
  return planToday({
    studyDay: today,
    settings,
    dueCount,
    pendingNewCards,
    busy,
    reviewsDoneToday,
    tracks: trackPlans,
    testRemaining,
    streak,
  });
}

/** POST /api/today/busy (FR14). Idempotent. */
export async function setBusy(db: D1Database, userId: number, now: Date): Promise<void> {
  await drizzle(db)
    .insert(dayFlags)
    .values({ userId, studyDay: studyDay(now), busy: 1 })
    .onConflictDoUpdate({ target: [dayFlags.userId, dayFlags.studyDay], set: { busy: 1 } });
}

/** Due now, not suspended (leech), card and its topic not retired (same rule as the review queue). */
export async function countDue(db: D1Database, userId: number, now: Date): Promise<number> {
  const [row] = await drizzle(db)
    .select({ n: count() })
    .from(cardState)
    .innerJoin(cards, eq(cards.id, cardState.cardId))
    .innerJoin(topics, eq(topics.id, cards.topicId))
    .where(
      and(
        eq(cardState.userId, userId),
        eq(cardState.suspended, 0),
        lte(cardState.dueAt, now.toISOString()),
        eq(cards.retired, 0),
        eq(topics.retired, 0),
      ),
    );
  return row?.n ?? 0;
}

export async function countReviewsOn(db: D1Database, userId: number, day: string): Promise<number> {
  const [row] = await drizzle(db)
    .select({ n: count() })
    .from(reviewLog)
    .where(and(eq(reviewLog.userId, userId), eq(reviewLog.studyDay, day)));
  return row?.n ?? 0;
}

/**
 * Active study days for the streak (FR10, FR14): any day with a review, a test attempt, a completed lesson,
 * or busy mode on. One UNION over all of the user's days (no lookback cap; a few hundred rows at most).
 */
export const STREAK_DAYS_SQL = `
  SELECT study_day AS day FROM review_log WHERE user_id = ?
  UNION SELECT study_day FROM test_attempts WHERE user_id = ?
  UNION SELECT completed_day FROM topic_progress WHERE user_id = ? AND completed_day IS NOT NULL
  UNION SELECT study_day FROM day_flags WHERE user_id = ? AND busy = 1`;

export async function loadStreak(db: D1Database, userId: number, today: string): Promise<number> {
  const { results } = await db
    .prepare(STREAK_DAYS_SQL)
    .bind(userId, userId, userId, userId)
    .all<{ day: string }>();
  return computeStreak(
    results.map((r) => r.day),
    today,
  );
}

/**
 * Per live track: lessons completed today, unlearned topic count and the next topic.
 * Next = the oldest started-but-incomplete topic; otherwise the lowest topic order across the
 * track's live domains (tie-break: domain order, then topic id).
 */
async function loadTracks(db: D1Database, userId: number, today: string): Promise<TrackPlanInput[]> {
  const orm = drizzle(db);
  const [trackRows, openTopics, doneToday] = await Promise.all([
    orm
      .select({ id: tracks.id, name: tracks.name, lessonsPerDay: tracks.lessonsPerDay })
      .from(tracks)
      .where(eq(tracks.retired, 0))
      .orderBy(asc(tracks.orderIndex), asc(tracks.id)),
    orm
      .select({
        id: topics.id,
        title: topics.title,
        order: topics.orderIndex,
        domainName: domains.name,
        domainOrder: domains.orderIndex,
        trackId: domains.trackId,
        startedAt: topicProgress.startedAt,
      })
      .from(topics)
      .innerJoin(domains, and(eq(domains.id, topics.domainId), eq(domains.retired, 0)))
      .leftJoin(topicProgress, and(eq(topicProgress.topicId, topics.id), eq(topicProgress.userId, userId)))
      .where(and(eq(topics.retired, 0), isNull(topicProgress.completedAt))),
    orm
      .select({ trackId: domains.trackId, n: countDistinct(topicProgress.topicId) })
      .from(topicProgress)
      .innerJoin(topics, eq(topics.id, topicProgress.topicId))
      .innerJoin(domains, eq(domains.id, topics.domainId))
      .where(and(eq(topicProgress.userId, userId), eq(topicProgress.completedDay, today)))
      .groupBy(domains.trackId),
  ]);

  const doneByTrack = new Map(doneToday.map((r) => [r.trackId, r.n]));
  return trackRows.map((t) => {
    const open = openTopics.filter((o) => o.trackId === t.id);
    const started = open
      .filter((o) => o.startedAt != null)
      .sort((a, b) => a.startedAt!.localeCompare(b.startedAt!) || a.id.localeCompare(b.id));
    const byOrder = [...open].sort((a, b) => a.order - b.order || a.domainOrder - b.domainOrder || a.id.localeCompare(b.id));
    const pick = started[0] ?? byOrder[0];
    const next: TopicSummary | null = pick ? { id: pick.id, title: pick.title, domainName: pick.domainName } : null;
    return {
      id: t.id,
      name: t.name,
      lessonsPerDay: t.lessonsPerDay,
      completedToday: doneByTrack.get(t.id) ?? 0,
      next,
      remainingTopics: open.length,
    };
  });
}
