import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { Card, ContentBundle, Topic } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import { studyDay } from "../../src/core/day";
import { reviveCard } from "../../src/core/fsrs";
import type { CompleteResult, Settings, TodayPlan, TopicDetail } from "../../src/core/types";
import app from "../../src/worker/index";
import { completeTopic, introduceNewCards, startTopic } from "../../src/worker/services/lessons";
import { getToday } from "../../src/worker/services/today";

// ---------------------------------------------------------------------------
// Fixture content
// ---------------------------------------------------------------------------

const topicOf = (id: string, domain: string, order: number): Topic => ({
  id,
  domain,
  title: `Title ${id}`,
  order,
  sources: ["https://example.com"],
  preQuestions: [`Why ${id}?`, `How ${id}?`],
  lessonMd: `# Lesson ${id}`,
});

const cardsFor = (topic: string, n: number): Card[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `${topic}-c${String(i + 1).padStart(2, "0")}`,
    topic,
    kind: "qa",
    front: `front ${i}`,
    back: `back ${i}`,
  }));

function fixture(): ContentBundle {
  return {
    tracks: [
      { id: "tech", name: "Kỹ thuật", lessonsPerDay: 1, order: 0 },
      { id: "jp", name: "Tiếng Nhật", lessonsPerDay: 1, order: 1 },
    ],
    domains: [
      { id: "be", track: "tech", name: "Backend", order: 1 },
      { id: "dbs", track: "tech", name: "Databases", order: 2 },
      { id: "jlpt", track: "jp", name: "JLPT N3", order: 1 },
    ],
    topics: [
      topicOf("ta", "be", 1),
      topicOf("tb", "be", 2),
      topicOf("tc", "be", 5),
      topicOf("da", "dbs", 1),
      topicOf("ja", "jlpt", 1),
    ],
    cards: [...cardsFor("ta", 20), ...cardsFor("tb", 20), ...cardsFor("da", 3), ...cardsFor("ja", 2)],
    questions: [],
  };
}

async function seed(bundle: ContentBundle = fixture(), seedRev = 1) {
  await env.DB.batch(toSeedSql(bundle, seedRev).map((s) => env.DB.prepare(s)));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const A = "a@x";
const B = "b@x";

function call(path: string, init: RequestInit = {}, email = A) {
  return app.request(path, init, { ...env, DEV_BYPASS_AUTH: "1", DEV_USER_EMAIL: email });
}

const post = (path: string, body?: unknown, email = A) =>
  call(
    path,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    email,
  );

const put = (path: string, body: unknown, email = A) =>
  call(path, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, email);

async function userId(email: string): Promise<number> {
  const res = await call("/api/me", {}, email);
  return ((await res.json()) as { userId: number }).userId;
}

async function count(sql: string, ...binds: unknown[]): Promise<number> {
  const row = await env.DB.prepare(sql).bind(...binds).first<{ n: number }>();
  return row!.n;
}

/** Start + complete through the services with a fixed clock. */
async function learn(uid: number, topicId: string, at: string): Promise<CompleteResult> {
  await startTopic(env.DB, uid, topicId, ["?"], new Date(at));
  return completeTopic(env.DB, uid, topicId, new Date(at));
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
    "settings",
    "day_flags",
  ];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await seed();
});

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

describe("settings", () => {
  it("GET returns defaults when nothing is stored", async () => {
    const res = await call("/api/settings");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ newCardsPerDay: 15, maxReviewsPerDay: 150, testSize: 8, backlogPause: 200 });
  });

  it("PUT merges a partial update and returns the full settings", async () => {
    const res = await put("/api/settings", { newCardsPerDay: 5, testSize: 0 });
    expect(res.status).toBe(200);
    const expected: Settings = { newCardsPerDay: 5, maxReviewsPerDay: 150, testSize: 0, backlogPause: 200 };
    expect(await res.json()).toEqual(expected);
    expect(await (await call("/api/settings")).json()).toEqual(expected);

    // second partial update keeps the first
    const res2 = await put("/api/settings", { backlogPause: 50 });
    expect(await res2.json()).toEqual({ ...expected, backlogPause: 50 });
  });

  it.each([
    [{ newCardsPerDay: -1 }],
    [{ newCardsPerDay: 1.5 }],
    [{ newCardsPerDay: "5" }],
    [{ bogus: 1 }],
    [[1, 2]],
  ])("PUT rejects %j with 400 JSON", async (body) => {
    const res = await put("/api/settings", body);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty("error");
  });

  it("PUT rejects a non-JSON body with 400", async () => {
    const res = await call("/api/settings", { method: "PUT", body: "not json" });
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty("error");
  });

  it("settings are per user", async () => {
    await put("/api/settings", { newCardsPerDay: 3 }, A);
    expect(await (await call("/api/settings", {}, B)).json()).toMatchObject({ newCardsPerDay: 15 });
  });
});

// ---------------------------------------------------------------------------
// Lessons: anti-peek, start, complete
// ---------------------------------------------------------------------------

describe("lessons", () => {
  it("GET /api/topics/:id hides the lesson body until start (answer-first)", async () => {
    const res = await call("/api/topics/ta");
    expect(res.status).toBe(200);
    const before = (await res.json()) as TopicDetail;
    expect(before.lessonMd).toBeNull();
    expect(before.preQuestions).toEqual(["Why ta?", "How ta?"]);
    expect(before.progress).toBeNull();
    expect(before.topic).toMatchObject({ id: "ta", title: "Title ta", domainName: "Backend", trackId: "tech" });

    const started = await post("/api/topics/ta/start", { preAnswers: ["vì nhanh", "không biết"] });
    expect(started.status).toBe(200);
    expect(((await started.json()) as TopicDetail).lessonMd).toBe("# Lesson ta");

    const after = (await (await call("/api/topics/ta")).json()) as TopicDetail;
    expect(after.lessonMd).toBe("# Lesson ta");
    expect(after.progress).toMatchObject({ preAnswers: ["vì nhanh", "không biết"], completedAt: null });
    expect(after.progress!.startedAt).toEqual(expect.any(String));
  });

  it("unknown or retired topic → 404 JSON", async () => {
    await env.DB.prepare("UPDATE topics SET retired = 1 WHERE id = 'tc'").run();
    for (const path of ["/api/topics/nope", "/api/topics/tc"]) {
      const res = await call(path);
      expect(res.status).toBe(404);
      expect(await res.json()).toHaveProperty("error");
    }
    expect((await post("/api/topics/nope/start", { preAnswers: [] })).status).toBe(404);
    expect((await post("/api/topics/nope/complete")).status).toBe(404);
  });

  it("start validates its body", async () => {
    expect((await post("/api/topics/ta/start", { preAnswers: "x" })).status).toBe(400);
    expect((await post("/api/topics/ta/start", {})).status).toBe(400);
    expect((await post("/api/topics/ta/start")).status).toBe(400);
  });

  it("start is idempotent: started_at and the first answers are kept", async () => {
    const uid = await userId(A);
    await startTopic(env.DB, uid, "ta", ["first"], new Date("2026-12-12T01:00:00Z"));
    await startTopic(env.DB, uid, "ta", ["second"], new Date("2026-12-12T02:00:00Z"));
    const row = await env.DB.prepare("SELECT started_at, pre_answers_json FROM topic_progress WHERE user_id = ? AND topic_id = 'ta'")
      .bind(uid)
      .first();
    expect(row).toEqual({ started_at: "2026-12-12T01:00:00.000Z", pre_answers_json: '["first"]' });
  });

  it("complete requires start first", async () => {
    const res = await post("/api/topics/ta/complete");
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty("error");
  });

  it("complete introduces 15 of 20 cards, queues 5; repeat is idempotent", async () => {
    await post("/api/topics/ta/start", { preAnswers: ["?"] });
    const res = await post("/api/topics/ta/complete");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ introduced: 15, queued: 5 });

    const again = await post("/api/topics/ta/complete");
    expect(await again.json()).toEqual({ introduced: 0, queued: 5 });

    const uid = await userId(A);
    const today = studyDay(new Date());
    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ? AND introduced_day = ?", uid, today)).toBe(15);
    // lowest card ids first within a topic
    const ids = await env.DB.prepare("SELECT card_id, fsrs_json, due_at FROM card_state WHERE user_id = ? ORDER BY card_id")
      .bind(uid)
      .all<{ card_id: string; fsrs_json: string; due_at: string }>();
    expect(ids.results.map((r) => r.card_id)).toEqual(cardsFor("ta", 15).map((c) => c.id));
    const first = ids.results[0];
    expect(first.due_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(reviveCard(first.fsrs_json)).toMatchObject({ cardId: "ta-c01", state: 0 });

    const progress = await env.DB.prepare("SELECT completed_day FROM topic_progress WHERE user_id = ? AND topic_id = 'ta'")
      .bind(uid)
      .first("completed_day");
    expect(progress).toBe(today);
  });

  it("respects a lowered newCardsPerDay", async () => {
    await put("/api/settings", { newCardsPerDay: 4 });
    await post("/api/topics/ta/start", { preAnswers: ["?"] });
    expect(await (await post("/api/topics/ta/complete")).json()).toEqual({ introduced: 4, queued: 16 });
  });

  it("next study day tops up the remaining 5 (via today)", async () => {
    const uid = await userId(A);
    expect(await learn(uid, "ta", "2026-12-12T10:00:00Z")).toEqual({ introduced: 15, queued: 5 });

    // same study day: nothing more
    const same = await getToday(env.DB, uid, new Date("2026-12-12T18:00:00Z"));
    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ?", uid)).toBe(15);
    expect(same.studyDay).toBe("2026-12-12");

    // 2026-12-13 starts at 2026-12-12T19:00Z (04:00 JST)
    const next = await getToday(env.DB, uid, new Date("2026-12-12T20:00:00Z"));
    expect(next.studyDay).toBe("2026-12-13");
    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ?", uid)).toBe(20);
    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ? AND introduced_day = '2026-12-13'", uid)).toBe(5);
    expect(next.reviews.due).toBe(20);
  });

  it("caps around 04:00 JST: 18:59Z and 19:01Z are different study days", async () => {
    const uid = await userId(A);
    expect(await learn(uid, "ta", "2026-12-12T18:59:00Z")).toEqual({ introduced: 15, queued: 5 });
    // new study day: ta's 5 leftovers go first (oldest completed), then 10 of tb
    expect(await learn(uid, "tb", "2026-12-12T19:01:00Z")).toEqual({ introduced: 15, queued: 10 });

    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ? AND card_id LIKE 'ta-%'", uid)).toBe(20);
    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ? AND card_id LIKE 'tb-%'", uid)).toBe(10);
    const days = await env.DB.prepare("SELECT topic_id, completed_day FROM topic_progress WHERE user_id = ? ORDER BY topic_id")
      .bind(uid)
      .all();
    expect(days.results).toEqual([
      { topic_id: "ta", completed_day: "2026-12-12" },
      { topic_id: "tb", completed_day: "2026-12-13" },
    ]);
  });

  it("caps around 04:00 JST: two completions before 19:00Z share one day's cap", async () => {
    const uid = await userId(A);
    expect(await learn(uid, "ta", "2026-12-12T10:00:00Z")).toEqual({ introduced: 15, queued: 5 });
    expect(await learn(uid, "tb", "2026-12-12T18:59:00Z")).toEqual({ introduced: 0, queued: 20 });
  });

  it("introduceNewCards skips retired cards and returns 0 when nothing is pending", async () => {
    const uid = await userId(A);
    await env.DB.prepare("UPDATE cards SET retired = 1 WHERE id IN ('da-c01', 'da-c02')").run();
    expect(await learn(uid, "da", "2026-12-12T10:00:00Z")).toEqual({ introduced: 1, queued: 0 });
    expect(await introduceNewCards(env.DB, uid, new Date("2026-12-13T10:00:00Z"))).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Today
// ---------------------------------------------------------------------------

describe("today", () => {
  it("GET /api/today returns a plan with one lesson per track", async () => {
    const res = await call("/api/today");
    expect(res.status).toBe(200);
    const plan = (await res.json()) as TodayPlan;
    expect(plan.studyDay).toBe(studyDay(new Date()));
    expect(plan.reviews).toEqual({ due: 0, remainingCap: 150 });
    expect(plan.test).toEqual({ remaining: 0 });
    expect(plan.lessons).toEqual([
      { trackId: "tech", trackName: "Kỹ thuật", topic: { id: "ta", title: "Title ta", domainName: "Backend" }, doneForToday: false },
      { trackId: "jp", trackName: "Tiếng Nhật", topic: { id: "ja", title: "Title ja", domainName: "JLPT N3" }, doneForToday: false },
    ]);
    expect(plan.pausedNewLessons).toBe(false);
    expect(plan.busy).toBe(false);
    expect(plan.lowRunway).toEqual([
      { trackId: "tech", remainingTopics: 4 },
      { trackId: "jp", remainingTopics: 1 },
    ]);
    expect(plan.streak).toBe(0);
  });

  it("requires auth", async () => {
    const noBypass = { ...env, DEV_BYPASS_AUTH: "", ACCESS_AUD: "aud", ACCESS_TEAM: "team" };
    for (const [path, method] of [
      ["/api/today", "GET"],
      ["/api/today/busy", "POST"],
      ["/api/settings", "GET"],
      ["/api/topics/ta", "GET"],
      ["/api/topics/ta/start", "POST"],
      ["/api/topics/ta/complete", "POST"],
    ]) {
      const res = await app.request(path, { method }, noBypass);
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("next topic: lowest order across domains (tie → domain order), skips completed/retired, started wins", async () => {
    const uid = await userId(A);
    // a retired topic and a topic in a retired domain with lower orders must never be picked
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json, retired, seed_rev) VALUES ('t0', 'be', 'old', 0, '', '[]', '[]', 1, 1)",
      ),
      env.DB.prepare("INSERT INTO domains (id, track_id, name, order_index, retired, seed_rev) VALUES ('gone', 'tech', 'Gone', 0, 1, 1)"),
      env.DB.prepare(
        "INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json, retired, seed_rev) VALUES ('g0', 'gone', 'g', 0, '', '[]', '[]', 0, 1)",
      ),
    ]);

    const day1 = new Date("2026-12-12T10:00:00Z");
    let plan = await getToday(env.DB, uid, day1);
    expect(plan.lessons[0].topic?.id).toBe("ta");

    await learn(uid, "ta", "2026-12-12T10:00:00Z");
    plan = await getToday(env.DB, uid, day1);
    expect(plan.lessons[0]).toMatchObject({ doneForToday: true, topic: null });

    // next day: da (order 1, domain 2) beats tb (order 2, domain 1)
    const day2 = new Date("2026-12-13T10:00:00Z");
    plan = await getToday(env.DB, uid, day2);
    expect(plan.lessons[0]).toMatchObject({ doneForToday: false, topic: { id: "da", domainName: "Databases" } });
    expect(plan.lowRunway).toContainEqual({ trackId: "tech", remainingTopics: 3 });

    // a started-but-incomplete topic wins over the lowest order
    await startTopic(env.DB, uid, "tc", ["?"], day2);
    plan = await getToday(env.DB, uid, day2);
    expect(plan.lessons[0].topic?.id).toBe("tc");
  });

  it("counts due (not suspended, not retired), reviews done today and streak", async () => {
    const uid = await userId(A);
    const now = new Date("2026-12-16T10:00:00Z"); // Wed, study day 2026-12-16
    const past = "2026-12-15T00:00:00.000Z";
    const future = "2026-12-20T00:00:00.000Z";
    const st = (card: string, due: string, suspended = 0) =>
      env.DB.prepare("INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day, suspended) VALUES (?, ?, '{}', ?, '2026-12-01', ?)").bind(
        uid,
        card,
        due,
        suspended,
      );
    const log = (id: string, day: string) =>
      env.DB.prepare(
        "INSERT INTO review_log (user_id, client_review_id, card_id, rating, reviewed_at, study_day) VALUES (?, ?, 'ta-c01', 3, '2026-12-16T00:00:00.000Z', ?)",
      ).bind(uid, id, day);
    await env.DB.prepare("UPDATE cards SET retired = 1 WHERE id = 'ta-c04'").run();
    await env.DB.batch([
      st("ta-c01", past),
      st("ta-c02", past),
      st("ta-c03", past, 1), // suspended leech
      st("ta-c04", past), // retired card
      st("ta-c05", future),
      log("r1", "2026-12-14"),
      log("r2", "2026-12-15"),
      log("r3", "2026-12-16"),
      log("r4", "2026-12-16"),
    ]);
    const plan = await getToday(env.DB, uid, now);
    expect(plan.reviews).toEqual({ due: 2, remainingCap: 148 });
    expect(plan.streak).toBe(3);
  });

  it("pauses new lessons when the due backlog exceeds backlogPause", async () => {
    const uid = await userId(A);
    await put("/api/settings", { backlogPause: 1 });
    await learn(uid, "da", "2026-12-12T10:00:00Z"); // 3 cards due
    const plan = await getToday(env.DB, uid, new Date("2026-12-13T10:00:00Z"));
    expect(plan.pausedNewLessons).toBe(true);
    expect(plan.pauseReason).toBe("backlog");
    expect(plan.lessons.every((l) => l.topic === null)).toBe(true);
  });

  it("POST /api/today/busy flags today; twice is harmless", async () => {
    for (let i = 0; i < 2; i++) {
      const res = await post("/api/today/busy");
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    }
    const uid = await userId(A);
    const rows = await env.DB.prepare("SELECT study_day, busy FROM day_flags WHERE user_id = ?").bind(uid).all();
    expect(rows.results).toEqual([{ study_day: studyDay(new Date()), busy: 1 }]);

    const plan = (await (await call("/api/today")).json()) as TodayPlan;
    expect(plan.busy).toBe(true);
    expect(plan.pauseReason).toBe("busy");
    expect(plan.reviews.remainingCap).toBe(10);
    expect(plan.lessons.every((l) => l.topic === null)).toBe(true);

    // other user is not busy
    expect(((await (await call("/api/today", {}, B)).json()) as TodayPlan).busy).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Two users
// ---------------------------------------------------------------------------

describe("isolation", () => {
  it("one user's lessons and cards never leak into another's", async () => {
    await post("/api/topics/ta/start", { preAnswers: ["a"] }, A);
    expect(await (await post("/api/topics/ta/complete", undefined, A)).json()).toEqual({ introduced: 15, queued: 5 });

    const planB = (await (await call("/api/today", {}, B)).json()) as TodayPlan;
    expect(planB.reviews.due).toBe(0);
    expect(planB.pausedNewLessons).toBe(false);
    expect(planB.lessons[0]).toMatchObject({ doneForToday: false, topic: { id: "ta" } });

    const detailB = (await (await call("/api/topics/ta", {}, B)).json()) as TopicDetail;
    expect(detailB.progress).toBeNull();
    expect(detailB.lessonMd).toBeNull();
    expect((await post("/api/topics/ta/complete", undefined, B)).status).toBe(400);

    await post("/api/topics/ta/start", { preAnswers: ["b"] }, B);
    expect(await (await post("/api/topics/ta/complete", undefined, B)).json()).toEqual({ introduced: 15, queued: 5 });

    const [ua, ub] = [await userId(A), await userId(B)];
    expect(ua).not.toBe(ub);
    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ?", ua)).toBe(15);
    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ?", ub)).toBe(15);

    const planA = (await (await call("/api/today", {}, A)).json()) as TodayPlan;
    expect(planA.reviews.due).toBe(15);
    expect(planA.lessons[0]).toMatchObject({ doneForToday: true, topic: null });
  });
});
