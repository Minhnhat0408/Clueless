import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { ContentBundle, Question, Topic } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import app from "../../src/worker/index";
import { getHeatmap, getMastery, getProgress } from "../../src/worker/services/progress";
import { joinSeedCourses } from "./join";

// Fixed clock: 12:00 JST, study day 2026-12-11. Day-dependent assertions call services directly.
const NOW = new Date("2026-12-11T03:00:00.000Z");
const TODAY = "2026-12-11";

const topicOf = (id: string, domain: string, order: number): Topic => ({
  id,
  domain,
  title: `Title ${id}`,
  order,
  sources: ["https://example.com"],
  preQuestions: [`Why ${id}?`],
  lessonMd: `# Lesson ${id}`,
  links: [],
});

const mcq = (id: string, topic: string): Question => ({
  id,
  topic,
  kind: "mcq",
  prompt: `MCQ ${id}`,
  choices: ["A", "B"],
  answerIndex: 0,
  explanation: "x",
});
const free = (id: string, topic: string): Question => ({
  id,
  topic,
  kind: "free",
  prompt: `Free ${id}`,
  modelAnswer: "m",
  rubric: ["r"],
});

const fixture = (): ContentBundle => ({
  tracks: [
    { id: "tech", name: "Tech", order: 0 },
    { id: "jp", name: "Japanese", order: 1 },
  ],
  domains: [
    { id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 },
    { id: "fe", track: "tech", name: "Frontend", order: 2, lessonsPerDay: 0 },
    { id: "biz", track: "jp", name: "Business JP", order: 1, lessonsPerDay: 1 },
  ],
  topics: [
    topicOf("t1", "be", 1),
    topicOf("t2", "be", 2),
    topicOf("t3", "be", 3), // will be retired
    topicOf("t4", "fe", 1),
    topicOf("t5", "biz", 1),
  ],
  cards: [],
  questions: [mcq("t1-m", "t1"), free("t1-f", "t1"), free("t2-f", "t2"), mcq("t1-m2", "t1")],
});

const A = "a@x";
const B = "b@x";

function call(path: string, email = A) {
  return app.request(path, {}, { ...env, DEV_BYPASS_AUTH: "1", DEV_USER_EMAIL: email });
}

async function userId(email: string): Promise<number> {
  const res = await call("/api/me", email);
  return ((await res.json()) as { userId: number }).userId;
}

let logSeq = 0;
/** Review log row. `state` is the FSRS state before the review (2 = review). */
function log(uid: number, day: string, rating: number, state: number | null = 2) {
  logSeq += 1;
  return env.DB.prepare(
    "INSERT INTO review_log (user_id, client_review_id, card_id, rating, reviewed_at, study_day, revlog_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(
    uid,
    `rev-${logSeq}`,
    `card-${logSeq}`,
    rating,
    `${day}T03:00:00.000Z`,
    day,
    state == null ? null : JSON.stringify({ state, rating }),
  );
}

let attSeq = 0;
function attempt(uid: number, qid: string, day: string, score: number | null, at = `${day}T03:00:00.000Z`) {
  attSeq += 1;
  return env.DB.prepare(
    "INSERT INTO test_attempts (user_id, client_attempt_id, question_id, study_day, answered_at, score, grader) VALUES (?, ?, ?, ?, ?, ?, ?)",
  ).bind(uid, `att-${attSeq}`, qid, day, at, score, score == null ? null : "auto");
}

async function complete(uid: number, topicIds: string[]) {
  await env.DB.batch(
    topicIds.map((t) =>
      env.DB.prepare(
        "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, ?, ?, ?, ?)",
      ).bind(uid, t, "2026-12-01T00:00:00.000Z", "2026-12-02T00:00:00.000Z", "2026-12-02"),
    ),
  );
}

beforeEach(async () => {
  const tables = [
    "tracks",
    "domains",
    "topics",
    "cards",
    "questions",
    "users",
    "topic_progress",
    "card_state",
    "review_log",
    "question_state",
    "test_attempts",
    "settings",
    "day_flags",
    "user_domains",
  ];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.batch(toSeedSql(fixture(), 1).map((s) => env.DB.prepare(s)));
  await env.DB.prepare("UPDATE topics SET retired = 1 WHERE id = 't3'").run();
  await joinSeedCourses(A, B);
});

describe("GET /api/progress", () => {
  it("per-domain done/total excludes retired topics, domains and tracks; ordered track then domain", async () => {
    const uid = await userId(A);
    await complete(uid, ["t1", "t3", "t5"]); // t3 retired: must not count
    const p = await getProgress(env.DB, uid, NOW);
    expect(p.domains).toEqual([
      { id: "be", name: "Backend", trackName: "Tech", done: 1, total: 2, planned: 0 },
      { id: "fe", name: "Frontend", trackName: "Tech", done: 0, total: 1, planned: 0 },
      { id: "biz", name: "Business JP", trackName: "Japanese", done: 1, total: 1, planned: 0 },
    ]);

    await env.DB.prepare("UPDATE domains SET retired = 1 WHERE id = 'fe'").run();
    await env.DB.prepare("UPDATE tracks SET retired = 1 WHERE id = 'jp'").run();
    const p2 = await getProgress(env.DB, uid, NOW);
    expect(p2.domains.map((d) => d.id)).toEqual(["be"]);
  });

  it("retention30d: 2 Good + 1 Again on review-state cards -> 2/3; ignores other states and old logs", async () => {
    const uid = await userId(A);
    await env.DB.batch([
      log(uid, TODAY, 3),
      log(uid, "2026-12-10", 3),
      log(uid, "2026-11-12", 1), // oldest day inside the window (today - 29)
      log(uid, TODAY, 1, 0), // learning/new state: excluded from retention, counted in reviews30d
      log(uid, TODAY, 1, null), // no revlog_json: counted in reviews30d only
      log(uid, "2026-11-11", 1), // outside window
    ]);
    const p = await getProgress(env.DB, uid, NOW);
    expect(p.retention30d).toBeCloseTo(2 / 3, 5);
    expect(p.reviews30d).toBe(5);
  });

  it("retention30d is null when no review-state logs; streak counts distinct study days", async () => {
    const uid = await userId(A);
    await env.DB.batch([log(uid, TODAY, 3, 0), log(uid, "2026-12-10", 3, 1), log(uid, "2026-12-10", 3, 1)]);
    const p = await getProgress(env.DB, uid, NOW);
    expect(p.retention30d).toBeNull();
    expect(p.reviews30d).toBe(3);
    expect(p.streak).toBe(2); // Thu 12-10, Fri 12-11
  });

  it("streak counts any study day with a review, a test attempt, a completed lesson or busy mode", async () => {
    const uid = await userId(A);
    const other = await userId(B);
    // Today Fri 12-11: review. Thu 12-10: test attempt only. Wed 12-09: completed lesson only.
    // Tue 12-08: busy only. Mon 12-07: nothing → the streak stops there (4).
    await env.DB.batch([
      log(uid, TODAY, 3),
      attempt(uid, "t1-m", "2026-12-10", 3),
      env.DB.prepare(
        "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, 't2', ?, ?, '2026-12-09')",
      ).bind(uid, "2026-12-09T01:00:00.000Z", "2026-12-09T02:00:00.000Z"),
      env.DB.prepare("INSERT INTO day_flags (user_id, study_day, busy) VALUES (?, '2026-12-08', 1)").bind(uid),
      // Not activity: a started-but-unfinished lesson, a cleared busy flag, another user's days.
      env.DB.prepare("INSERT INTO topic_progress (user_id, topic_id, started_at) VALUES (?, 't4', ?)").bind(uid, "2026-12-07T01:00:00.000Z"),
      env.DB.prepare("INSERT INTO day_flags (user_id, study_day, busy) VALUES (?, '2026-12-07', 0)").bind(uid),
      log(other, "2026-12-07", 3),
    ]);
    expect((await getProgress(env.DB, uid, NOW)).streak).toBe(4);
    expect((await getProgress(env.DB, other, NOW)).streak).toBe(0);
  });

  it("streak is not capped by a lookback window (200 consecutive weekdays)", async () => {
    const uid = await userId(A);
    const days: string[] = [];
    for (let d = new Date(`${TODAY}T00:00:00Z`); days.length < 200; d = new Date(d.getTime() - 86_400_000)) {
      const dow = d.getUTCDay();
      if (dow !== 0 && dow !== 6) days.push(d.toISOString().slice(0, 10));
    }
    const stmts = days.map((day) => log(uid, day, 3));
    for (let i = 0; i < stmts.length; i += 100) await env.DB.batch(stmts.slice(i, i + 100));
    expect((await getProgress(env.DB, uid, NOW)).streak).toBe(200);
  });

  it("total/done count written topics only; planned topics are reported separately", async () => {
    const b = fixture();
    const planned = (id: string, domain: string, order: number): Topic => ({
      ...topicOf(id, domain, order),
      preQuestions: [],
      lessonMd: "",
      planned: true,
    });
    b.topics.push(planned("p1", "be", 10), planned("p2", "be", 11), planned("p3", "fe", 10));
    await env.DB.batch(toSeedSql(b, 2).map((s) => env.DB.prepare(s)));
    await env.DB.prepare("UPDATE topics SET retired = 1 WHERE id = 't3'").run();
    const uid = await userId(A);
    // progress on a planned id (e.g. kept from an earlier version) never counts as done
    await complete(uid, ["t1", "p1"]);
    const p = await getProgress(env.DB, uid, NOW);
    expect(p.domains).toEqual([
      { id: "be", name: "Backend", trackName: "Tech", done: 1, total: 2, planned: 2 },
      { id: "fe", name: "Frontend", trackName: "Tech", done: 0, total: 1, planned: 1 },
      { id: "biz", name: "Business JP", trackName: "Japanese", done: 0, total: 1, planned: 0 },
    ]);
  });

  it("empty user: nothing but domains", async () => {
    const uid = await userId(A);
    const p = await getProgress(env.DB, uid, NOW);
    expect(p).toMatchObject({ retention30d: null, reviews30d: 0, streak: 0 });
    expect(p.domains.every((d) => d.done === 0)).toBe(true);
  });
});

describe("GET /api/progress/heatmap", () => {
  it("3 reviews + mcq correct + free score 3 on one day -> {reviews:3, tests:2, correct:2}", async () => {
    const uid = await userId(A);
    await env.DB.batch([
      log(uid, "2026-12-09", 3),
      log(uid, "2026-12-09", 3),
      log(uid, "2026-12-09", 1),
      attempt(uid, "t1-m", "2026-12-09", 3),
      attempt(uid, "t1-f", "2026-12-09", 3),
    ]);
    expect(await getHeatmap(env.DB, uid, NOW, 26)).toEqual({
      days: [{ day: "2026-12-09", reviews: 3, tests: 2, correct: 2 }],
    });
  });

  it("correct needs graded score >= 2; ungraded counts as a test only; days sorted; activity-only", async () => {
    const uid = await userId(A);
    await env.DB.batch([
      attempt(uid, "t1-f", "2026-12-08", 2),
      attempt(uid, "t1-f", "2026-12-08", 1),
      attempt(uid, "t1-m", "2026-12-08", 0),
      attempt(uid, "t1-f", "2026-12-08", null),
      log(uid, "2026-12-05", 4),
    ]);
    expect((await getHeatmap(env.DB, uid, NOW, 26)).days).toEqual([
      { day: "2026-12-05", reviews: 1, tests: 0, correct: 0 },
      { day: "2026-12-08", reviews: 0, tests: 4, correct: 1 },
    ]);
  });

  it("window is [today - weeks*7 + 1, today]", async () => {
    const uid = await userId(A);
    // weeks=1 -> 2026-12-05 .. 2026-12-11
    await env.DB.batch([log(uid, "2026-12-04", 3), log(uid, "2026-12-05", 3), log(uid, TODAY, 3), log(uid, "2026-12-12", 3)]);
    const days = (await getHeatmap(env.DB, uid, NOW, 1)).days.map((d) => d.day);
    expect(days).toEqual(["2026-12-05", TODAY]);
  });

  it("validates weeks over HTTP", async () => {
    for (const bad of ["0", "105", "abc", "1.5", "-1"]) {
      const res = await call(`/api/progress/heatmap?weeks=${bad}`);
      expect(res.status, bad).toBe(400);
      expect(await res.json()).toHaveProperty("error");
    }
    for (const ok of ["", "?weeks=1", "?weeks=104"]) {
      const res = await call(`/api/progress/heatmap${ok}`);
      expect(res.status, ok).toBe(200);
      expect(await res.json()).toHaveProperty("days");
    }
  });
});

describe("GET /api/progress/mastery", () => {
  it("6 attempts on a topic -> only the most recent 5 averaged; attempts = all graded", async () => {
    const uid = await userId(A);
    // t1: oldest scored 0 (dropped), then 3,3,3,3,0 -> mean of last five = 0.8
    await env.DB.batch([
      attempt(uid, "t1-m", "2026-12-01", 0),
      attempt(uid, "t1-m", "2026-12-02", 3),
      attempt(uid, "t1-f", "2026-12-03", 3),
      attempt(uid, "t1-m2", "2026-12-04", 3),
      attempt(uid, "t1-m", "2026-12-05", 3),
      attempt(uid, "t1-f", "2026-12-06", 0),
    ]);
    const { topics } = await getMastery(env.DB, uid);
    const t1 = topics.find((t) => t.topicId === "t1")!;
    expect(t1).toEqual({ topicId: "t1", title: "Title t1", domainId: "be", accuracy: 0.8, attempts: 6 });
  });

  it("free scores are score/3; ungraded excluded; retired topics excluded; untested -> null", async () => {
    const uid = await userId(A);
    await env.DB.batch([attempt(uid, "t2-f", "2026-12-03", 2), attempt(uid, "t2-f", "2026-12-04", 1), attempt(uid, "t2-f", "2026-12-05", null)]);
    const { topics } = await getMastery(env.DB, uid);
    expect(topics.map((t) => t.topicId)).toEqual(["t1", "t2", "t4", "t5"]); // t3 retired
    expect(topics.find((t) => t.topicId === "t2")).toMatchObject({ accuracy: 0.5, attempts: 2 });
    expect(topics.find((t) => t.topicId === "t1")).toMatchObject({ accuracy: null, attempts: 0 });
  });

  it("excludes planned topics", async () => {
    const b = fixture();
    b.topics.push({ ...topicOf("p1", "be", 10), preQuestions: [], lessonMd: "", planned: true });
    await env.DB.batch(toSeedSql(b, 2).map((s) => env.DB.prepare(s)));
    await env.DB.prepare("UPDATE topics SET retired = 1 WHERE id = 't3'").run();
    const { topics } = await getMastery(env.DB, await userId(A));
    expect(topics.map((t) => t.topicId)).toEqual(["t1", "t2", "t4", "t5"]);
  });

  it("recency by answered_at then id; retired questions excluded", async () => {
    const uid = await userId(A);
    await env.DB.prepare("UPDATE questions SET retired = 1 WHERE id = 't1-m2'").run();
    await env.DB.batch([
      // inserted newest-first so id order disagrees with answered_at order
      attempt(uid, "t1-m", "2026-12-06", 0, "2026-12-06T03:00:00.000Z"),
      attempt(uid, "t1-m", "2026-12-05", 3, "2026-12-05T03:00:00.000Z"),
      attempt(uid, "t1-m", "2026-12-04", 3, "2026-12-04T03:00:00.000Z"),
      attempt(uid, "t1-m", "2026-12-03", 3, "2026-12-03T03:00:00.000Z"),
      attempt(uid, "t1-m", "2026-12-02", 3, "2026-12-02T03:00:00.000Z"),
      attempt(uid, "t1-m", "2026-12-01", 0, "2026-12-01T03:00:00.000Z"), // oldest: dropped
      attempt(uid, "t1-m2", "2026-12-07", 0), // retired question: ignored entirely
    ]);
    const t1 = (await getMastery(env.DB, uid)).topics.find((t) => t.topicId === "t1")!;
    expect(t1.accuracy).toBeCloseTo(0.8, 5);
    expect(t1.attempts).toBe(6);
  });
});

describe("isolation and auth", () => {
  it("never mixes users' data across all three endpoints", async () => {
    const a = await userId(A);
    const b = await userId(B);
    await complete(a, ["t1"]);
    await env.DB.batch([log(a, TODAY, 3), log(a, TODAY, 1), attempt(a, "t1-m", TODAY, 3)]);

    for (const [path, pick] of [
      ["/api/progress", (j: any) => [j.reviews30d, j.streak, j.retention30d, j.domains.map((d: any) => d.done)]],
      ["/api/progress/heatmap", (j: any) => j.days],
      ["/api/progress/mastery", (j: any) => j.topics.map((t: any) => [t.accuracy, t.attempts])],
    ] as const) {
      const jb = await (await call(path, B)).json();
      expect(JSON.stringify(pick(jb)), path).not.toMatch(/\b[1-9]\d*\b|0\.\d|\{/);
    }
    expect(b).not.toBe(a);

    const ja = (await (await call("/api/progress/mastery", A)).json()) as any;
    expect(ja.topics.find((t: any) => t.topicId === "t1")).toMatchObject({ accuracy: 1, attempts: 1 });
  });

  it("rejects unauthenticated requests", async () => {
    for (const p of ["/api/progress", "/api/progress/heatmap", "/api/progress/mastery"]) {
      const res = await app.request(p, {}, { ...env, DEV_BYPASS_AUTH: "" });
      expect(res.status, p).toBeGreaterThanOrEqual(401);
    }
  });
});
