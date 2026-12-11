import { and, asc, count, desc, eq, gte, isNotNull, lte, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { addDays, studyDay } from "../../core/day";
import { domains, questions, reviewLog, testAttempts, topicProgress, topics, tracks } from "../db/schema";
import { loadStreak } from "./today";

const RETENTION_WINDOW_DAYS = 30;
/** ts-fsrs `State.Review`; revlog_json.state is the card state BEFORE the review. */
const STATE_REVIEW = 2;
/** Mastery = mean accuracy of this many most recent graded attempts per topic. */
const MASTERY_WINDOW = 5;
/** Graded attempts count as "correct" from this score up (0..3 scale). */
const CORRECT_MIN_SCORE = 2;
const MAX_SCORE = 3;

export interface DomainProgress {
  id: string;
  name: string;
  trackName: string;
  done: number;
  total: number;
}
export interface ProgressSummary {
  domains: DomainProgress[];
  retention30d: number | null;
  reviews30d: number;
  streak: number;
}
export interface HeatmapDay {
  day: string;
  reviews: number;
  tests: number;
  correct: number;
}
export interface TopicMastery {
  topicId: string;
  title: string;
  domainId: string;
  accuracy: number | null;
  attempts: number;
}

/** GET /api/progress (FR10): per-domain completion, 30-day retention, streak. */
export async function getProgress(db: D1Database, userId: number, now: Date): Promise<ProgressSummary> {
  const today = studyDay(now);
  const since = addDays(today, -(RETENTION_WINDOW_DAYS - 1));
  const orm = drizzle(db);
  const [domainRows, logs, streak] = await Promise.all([
    orm
      .select({
        id: domains.id,
        name: domains.name,
        trackName: tracks.name,
        total: count(topics.id),
        done: count(topicProgress.completedAt),
      })
      .from(domains)
      .innerJoin(tracks, and(eq(tracks.id, domains.trackId), eq(tracks.retired, 0)))
      .leftJoin(topics, and(eq(topics.domainId, domains.id), eq(topics.retired, 0)))
      .leftJoin(topicProgress, and(eq(topicProgress.topicId, topics.id), eq(topicProgress.userId, userId)))
      .where(eq(domains.retired, 0))
      .groupBy(domains.id)
      .orderBy(asc(tracks.orderIndex), asc(tracks.id), asc(domains.orderIndex), asc(domains.id)),
    orm
      .select({ rating: reviewLog.rating, revlogJson: reviewLog.revlogJson })
      .from(reviewLog)
      .where(and(eq(reviewLog.userId, userId), gte(reviewLog.studyDay, since), lte(reviewLog.studyDay, today))),
    loadStreak(db, userId, today),
  ]);

  let reviewState = 0;
  let remembered = 0;
  for (const l of logs) {
    if (revlogState(l.revlogJson) !== STATE_REVIEW) continue;
    reviewState += 1;
    if (l.rating !== 1) remembered += 1;
  }
  return {
    domains: domainRows,
    retention30d: reviewState === 0 ? null : remembered / reviewState,
    reviews30d: logs.length,
    streak,
  };
}

function revlogState(json: string | null): unknown {
  if (!json) return undefined;
  try {
    return (JSON.parse(json) as { state?: unknown } | null)?.state;
  } catch {
    return undefined;
  }
}

/** GET /api/progress/heatmap (FR10): activity per study day over the last `weeks` weeks (active days only). */
export async function getHeatmap(
  db: D1Database,
  userId: number,
  now: Date,
  weeks: number,
): Promise<{ days: HeatmapDay[] }> {
  const today = studyDay(now);
  const since = addDays(today, -(weeks * 7 - 1));
  const orm = drizzle(db);
  const [reviewRows, testRows] = await Promise.all([
    orm
      .select({ day: reviewLog.studyDay, n: count() })
      .from(reviewLog)
      .where(and(eq(reviewLog.userId, userId), gte(reviewLog.studyDay, since), lte(reviewLog.studyDay, today)))
      .groupBy(reviewLog.studyDay),
    orm
      .select({
        day: testAttempts.studyDay,
        n: count(),
        correct: sql<number>`coalesce(sum(${testAttempts.score} >= ${CORRECT_MIN_SCORE}), 0)`,
      })
      .from(testAttempts)
      .where(and(eq(testAttempts.userId, userId), gte(testAttempts.studyDay, since), lte(testAttempts.studyDay, today)))
      .groupBy(testAttempts.studyDay),
  ]);

  const byDay = new Map<string, HeatmapDay>();
  const entry = (day: string) => {
    let e = byDay.get(day);
    if (!e) byDay.set(day, (e = { day, reviews: 0, tests: 0, correct: 0 }));
    return e;
  };
  for (const r of reviewRows) entry(r.day).reviews = r.n;
  for (const t of testRows) Object.assign(entry(t.day), { tests: t.n, correct: Number(t.correct) });
  return { days: [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day)) };
}

/**
 * GET /api/progress/mastery (FR18): per live topic, mean accuracy (score / 3) of its most recent 5
 * graded attempts; `null` when never graded. Ungraded attempts and retired questions are ignored.
 */
export async function getMastery(db: D1Database, userId: number): Promise<{ topics: TopicMastery[] }> {
  const orm = drizzle(db);
  const [topicRows, attemptRows] = await Promise.all([
    orm
      .select({ topicId: topics.id, title: topics.title, domainId: topics.domainId })
      .from(topics)
      .innerJoin(domains, and(eq(domains.id, topics.domainId), eq(domains.retired, 0)))
      .innerJoin(tracks, and(eq(tracks.id, domains.trackId), eq(tracks.retired, 0)))
      .where(eq(topics.retired, 0))
      .orderBy(asc(tracks.orderIndex), asc(domains.orderIndex), asc(topics.orderIndex), asc(topics.id)),
    orm
      .select({ topicId: questions.topicId, score: testAttempts.score })
      .from(testAttempts)
      .innerJoin(questions, and(eq(questions.id, testAttempts.questionId), eq(questions.retired, 0)))
      .where(and(eq(testAttempts.userId, userId), isNotNull(testAttempts.score)))
      .orderBy(desc(testAttempts.answeredAt), desc(testAttempts.id)),
  ]);

  const scores = new Map<string, number[]>(); // newest first
  for (const a of attemptRows) {
    const list = scores.get(a.topicId);
    if (list) list.push(a.score!);
    else scores.set(a.topicId, [a.score!]);
  }
  return {
    topics: topicRows.map((t) => {
      const all = scores.get(t.topicId) ?? [];
      const recent = all.slice(0, MASTERY_WINDOW);
      const accuracy = recent.length === 0 ? null : recent.reduce((s, x) => s + x, 0) / (recent.length * MAX_SCORE);
      return { ...t, accuracy, attempts: all.length };
    }),
  };
}
