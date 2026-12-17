import { drizzle } from "drizzle-orm/d1";
import { and, asc, count, countDistinct, eq, isNull, lte, sql } from "drizzle-orm";
import { studyDay } from "../../core/day";
import { planToday } from "../../core/planner";
import { computeStreak } from "../../core/streak";
import { resolveDomainPrefs } from "../../core/domain-prefs";
import type { DomainPlanInput, TodayPlan, TopicSummary } from "../../core/types";
import { cards, cardState, dayFlags, domains, reviewLog, topicProgress, topics, tracks, userDomains } from "../db/schema";
import { busyFromRows, busyQuery, isBusy } from "./days";
import { domainEnabled, domainRowVisible } from "./domain-filter";
import { countPendingNewCards, introduceNewCards, introducedOnQuery, pendingNewCardsQuery } from "./lessons";
import { getSettings, settingsFromRows, settingsQuery } from "./settings";
import { answeredOnQuery, countTestRemaining, pickFromRows, testCandidatesQuery } from "./tests";

export { isBusy };

type Db = ReturnType<typeof drizzle>;
const n = (rows: { n: number }[]): number => rows[0]?.n ?? 0;

/** GET /api/today: tops up new cards first (none on a busy day), then gathers counts and plans. */
export async function getToday(db: D1Database, userId: number, now: Date): Promise<TodayPlan> {
  await introduceNewCards(db, userId, now);
  const today = studyDay(now);
  const [settings, dueCount, pendingNewCards, busy, reviewsDoneToday, domainPlans, testRemaining, streak] =
    await Promise.all([
      getSettings(db, userId),
      countDue(db, userId, now),
      countPendingNewCards(db, userId),
      isBusy(db, userId, today),
      countReviewsOn(db, userId, today),
      loadDomains(db, userId, today),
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
    domains: domainPlans,
    testRemaining,
    streak,
  });
}

export interface ReminderPlan {
  plan: TodayPlan;
  reviewsDoneToday: number;
}

/**
 * The Today plan for the reminder cron (FR11): READ-ONLY and ONE D1 round trip (a single batch), so a cron
 * run stays inside the Free plan's per-invocation limits and never introduces cards before the user could
 * still mark the day busy. The new-card top-up getToday would do is projected instead: on a non-busy day
 * min(pending, newCardsPerDay − introduced today) cards are counted as due and no longer pending, which is
 * exactly what getToday reports after its top-up. `streak` is not loaded (reminders never show it): 0.
 */
export async function getReminderPlan(db: D1Database, userId: number, now: Date): Promise<ReminderPlan> {
  const today = studyDay(now);
  const orm = drizzle(db);
  const [domainQ, openQ, doneQ, userDomainsQ] = domainQueries(orm, userId, today);
  const [settingsRows, busyRows, dueRows, pendingRows, introducedRows, reviewRows, domainRows, openTopics, doneToday, userDomainRows, candidates, answeredRows] =
    await orm.batch([
      settingsQuery(orm, userId),
      busyQuery(orm, userId, today),
      dueCountQuery(orm, userId, now),
      pendingNewCardsQuery(orm, userId),
      introducedOnQuery(orm, userId, today),
      reviewsOnQuery(orm, userId, today),
      domainQ,
      openQ,
      doneQ,
      userDomainsQ,
      testCandidatesQuery(orm, userId),
      answeredOnQuery(orm, userId, today),
    ]);
  const settings = settingsFromRows(settingsRows);
  const busy = busyFromRows(busyRows);
  const pending = n(pendingRows);
  const projected = busy ? 0 : Math.max(0, Math.min(pending, settings.newCardsPerDay - n(introducedRows)));
  const reviewsDoneToday = n(reviewRows);
  const plan = planToday({
    studyDay: today,
    settings,
    dueCount: n(dueRows) + projected,
    pendingNewCards: pending - projected,
    busy,
    reviewsDoneToday,
    domains: buildDomainPlans(domainRows, openTopics, doneToday, userDomainRows),
    testRemaining: pickFromRows({ settings, busy, candidates, answeredRows, now }).length,
    streak: 0,
  });
  return { plan, reviewsDoneToday };
}

/** POST /api/today/busy (FR14). Idempotent. */
export async function setBusy(db: D1Database, userId: number, now: Date): Promise<void> {
  await drizzle(db)
    .insert(dayFlags)
    .values({ userId, studyDay: studyDay(now), busy: 1 })
    .onConflictDoUpdate({ target: [dayFlags.userId, dayFlags.studyDay], set: { busy: 1 } });
}

/** DELETE /api/today/busy: turns busy mode off again for today's study day. Idempotent; no row is a no-op. */
export async function clearBusy(db: D1Database, userId: number, now: Date): Promise<void> {
  await drizzle(db)
    .update(dayFlags)
    .set({ busy: 0 })
    .where(and(eq(dayFlags.userId, userId), eq(dayFlags.studyDay, studyDay(now))));
}

/** Due now, not suspended (leech), card and its topic not retired, domain not disabled (same rule as the review queue). Unexecuted. */
export function dueCountQuery(orm: Db, userId: number, now: Date) {
  return orm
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
        domainEnabled(userId),
      ),
    );
}

export async function countDue(db: D1Database, userId: number, now: Date): Promise<number> {
  return n(await dueCountQuery(drizzle(db), userId, now));
}

/** Reviews logged on study day `day`. Unexecuted. */
export function reviewsOnQuery(orm: Db, userId: number, day: string) {
  return orm
    .select({ n: count() })
    .from(reviewLog)
    .where(and(eq(reviewLog.userId, userId), eq(reviewLog.studyDay, day)));
}

export async function countReviewsOn(db: D1Database, userId: number, day: string): Promise<number> {
  return n(await reviewsOnQuery(drizzle(db), userId, day));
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

/** The four unexecuted queries behind the per-domain plan (see buildDomainPlans). */
function domainQueries(orm: Db, userId: number, today: string) {
  return [
    // Live domains of live tracks, in track order then domain order.
    orm
      .select({
        id: domains.id,
        name: domains.name,
        trackId: domains.trackId,
        // Aliased: D1 batch rows are keyed by column name, so tracks.name would collide with domains.name.
        trackName: sql<string>`${tracks.name}`.as("track_name"),
        lessonsPerDay: domains.lessonsPerDay,
      })
      .from(domains)
      .innerJoin(tracks, and(eq(tracks.id, domains.trackId), eq(tracks.retired, 0)))
      .where(and(eq(domains.retired, 0), domainRowVisible(userId)))
      .orderBy(asc(tracks.orderIndex), asc(tracks.id), asc(domains.orderIndex), asc(domains.id)),
    orm
      .select({
        id: topics.id,
        title: topics.title,
        order: topics.orderIndex,
        domainId: topics.domainId,
        domainName: domains.name,
        startedAt: topicProgress.startedAt,
      })
      .from(topics)
      .innerJoin(domains, and(eq(domains.id, topics.domainId), eq(domains.retired, 0)))
      .leftJoin(topicProgress, and(eq(topicProgress.topicId, topics.id), eq(topicProgress.userId, userId)))
      // Planned topics (not written yet) are never a new lesson and never count toward the runway.
      .where(and(eq(topics.retired, 0), eq(topics.planned, 0), isNull(topicProgress.completedAt), domainEnabled(userId))),
    orm
      .select({ domainId: domains.id, n: countDistinct(topicProgress.topicId) })
      .from(topicProgress)
      .innerJoin(topics, eq(topics.id, topicProgress.topicId))
      .innerJoin(domains, eq(domains.id, topics.domainId))
      .where(and(eq(topicProgress.userId, userId), eq(topicProgress.completedDay, today), domainEnabled(userId)))
      .groupBy(domains.id),
    userDomainsQuery(orm, userId),
  ] as const;
}

/** This user's per-domain overrides (unexecuted). */
function userDomainsQuery(orm: Db, userId: number) {
  return orm
    .select({ domainId: userDomains.domainId, enabled: userDomains.enabled, lessonsPerDay: userDomains.lessonsPerDay })
    .from(userDomains)
    .where(eq(userDomains.userId, userId));
}

type DomainRow = { id: string; name: string; trackId: string; trackName: string; lessonsPerDay: number };
type OpenTopicRow = {
  id: string;
  title: string;
  order: number;
  domainId: string;
  domainName: string;
  startedAt: string | null;
};
type UserDomainRow = { domainId: string; enabled: number; lessonsPerDay: number | null };

/**
 * Per enabled live domain (rows arrive in track order, then domain order): lessons completed today, unlearned
 * topic count and the next topic, with lessonsPerDay resolved from the user's prefs. Disabled domains are dropped.
 * Next = the oldest started-but-incomplete topic; otherwise the lowest topic order (tie-break: topic id).
 */
function buildDomainPlans(
  domainRows: DomainRow[],
  openTopics: OpenTopicRow[],
  doneToday: { domainId: string; n: number }[],
  userDomainRows: UserDomainRow[],
): DomainPlanInput[] {
  const prefs = resolveDomainPrefs(domainRows, userDomainRows);
  const doneByDomain = new Map(doneToday.map((r) => [r.domainId, r.n]));
  return domainRows.flatMap((d) => {
    const pref = prefs.get(d.id)!;
    if (!pref.enabled) return [];
    const open = openTopics.filter((o) => o.domainId === d.id);
    const started = open
      .filter((o) => o.startedAt != null)
      .sort((a, b) => a.startedAt!.localeCompare(b.startedAt!) || a.id.localeCompare(b.id));
    const byOrder = [...open].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
    const pick = started[0] ?? byOrder[0];
    const next: TopicSummary | null = pick ? { id: pick.id, title: pick.title, domainName: pick.domainName } : null;
    return [
      {
        id: d.id,
        name: d.name,
        trackId: d.trackId,
        trackName: d.trackName,
        lessonsPerDay: pref.lessonsPerDay,
        completedToday: doneByDomain.get(d.id) ?? 0,
        next,
        remainingTopics: open.length,
      },
    ];
  });
}

async function loadDomains(db: D1Database, userId: number, today: string): Promise<DomainPlanInput[]> {
  const [a, b, c, d] = domainQueries(drizzle(db), userId, today);
  const [domainRows, openTopics, doneToday, userDomainRows] = await Promise.all([a, b, c, d]);
  return buildDomainPlans(domainRows, openTopics, doneToday, userDomainRows);
}
