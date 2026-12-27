import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { Card, ContentBundle, Topic } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import { studyDay } from "../../src/core/day";
import { reviveCard } from "../../src/core/fsrs";
import type { CompleteResult, Settings, TodayPlan, TopicDetail } from "../../src/core/types";
import app from "../../src/worker/index";
import { completeTopic, introduceNewCards, startTopic } from "../../src/worker/services/lessons";
import { getToday, setBusy } from "../../src/worker/services/today";
import { joinSeedCourses } from "./join";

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
  links: [],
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
      { id: "tech", name: "Kỹ thuật", order: 0 },
      { id: "jp", name: "Tiếng Nhật", order: 1 },
    ],
    domains: [
      { id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 },
      { id: "dbs", track: "tech", name: "Databases", order: 2, lessonsPerDay: 1 },
      { id: "jlpt", track: "jp", name: "JLPT N3", order: 1, lessonsPerDay: 1 },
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

/** One answer per pre-question (fixture topics have two). */
const ANSWERS = ["đoán 1", "đoán 2"];

/** Start + complete through the services with a fixed clock. */
async function learn(uid: number, topicId: string, at: string): Promise<CompleteResult> {
  await startTopic(env.DB, uid, topicId, ANSWERS, new Date(at));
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
    "user_domains",
  ];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await seed();
  await joinSeedCourses(A, B);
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
    [{ newCardsPerDay: 101 }],
    [{ maxReviewsPerDay: 1001 }],
    [{ testSize: 51 }],
    [{ backlogPause: 5001 }],
  ])("PUT rejects %j with 400 JSON", async (body) => {
    const res = await put("/api/settings", body);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty("error");
  });

  it("PUT accepts the upper bounds", async () => {
    const max: Settings = { newCardsPerDay: 100, maxReviewsPerDay: 1000, testSize: 50, backlogPause: 5000 };
    const res = await put("/api/settings", max);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(max);
  });

  it("PUT rejects a non-JSON body with 400", async () => {
    // Same-origin (as the app sends it): a text body without that Origin would be refused by CSRF first.
    const res = await call("/api/settings", { method: "PUT", headers: { Origin: "http://localhost" }, body: "not json" });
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

  it.each([[[]], [["", ""]], [["a", "   "]], [["only one"]], [["a", "b", "c"]]])(
    "start with preAnswers %j → 400 pre_answers_required, lesson stays locked",
    async (preAnswers) => {
      const res = await post("/api/topics/ta/start", { preAnswers });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "pre_answers_required" });
      const detail = (await (await call("/api/topics/ta")).json()) as TopicDetail;
      expect(detail.lessonMd).toBeNull();
      expect(detail.progress).toBeNull();
    },
  );

  it("start stores trimmed answers", async () => {
    await post("/api/topics/ta/start", { preAnswers: ["  vì nhanh ", "x"] });
    const detail = (await (await call("/api/topics/ta")).json()) as TopicDetail;
    expect(detail.progress?.preAnswers).toEqual(["vì nhanh", "x"]);
  });

  it("start validates its body", async () => {
    expect((await post("/api/topics/ta/start", { preAnswers: "x" })).status).toBe(400);
    expect((await post("/api/topics/ta/start", {})).status).toBe(400);
    expect((await post("/api/topics/ta/start")).status).toBe(400);
  });

  it("start is idempotent: started_at and the first answers are kept", async () => {
    const uid = await userId(A);
    await startTopic(env.DB, uid, "ta", ["first", "x"], new Date("2026-12-12T01:00:00Z"));
    await startTopic(env.DB, uid, "ta", ["second", "y"], new Date("2026-12-12T02:00:00Z"));
    const row = await env.DB.prepare("SELECT started_at, pre_answers_json FROM topic_progress WHERE user_id = ? AND topic_id = 'ta'")
      .bind(uid)
      .first();
    expect(row).toEqual({ started_at: "2026-12-12T01:00:00.000Z", pre_answers_json: '["first","x"]' });
  });

  it("complete requires start first", async () => {
    const res = await post("/api/topics/ta/complete");
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty("error");
  });

  it("complete introduces 15 of 20 cards, queues 5; repeat is idempotent", async () => {
    await post("/api/topics/ta/start", { preAnswers: ANSWERS });
    const res = await post("/api/topics/ta/complete");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ introduced: 15, queued: 5 });

    const again = await post("/api/topics/ta/complete");
    expect(await again.json()).toEqual({ introduced: 0, queued: 5 });

    const uid = await userId(A);
    // introduced_day and completed_day come from the same `now` inside complete (no wall-clock race here)
    const today = await env.DB.prepare("SELECT completed_day FROM topic_progress WHERE user_id = ? AND topic_id = 'ta'")
      .bind(uid)
      .first<string>("completed_day");
    expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ? AND introduced_day = ?", uid, today)).toBe(15);
    // lowest card ids first within a topic
    const ids = await env.DB.prepare("SELECT card_id, fsrs_json, due_at FROM card_state WHERE user_id = ? ORDER BY card_id")
      .bind(uid)
      .all<{ card_id: string; fsrs_json: string; due_at: string }>();
    expect(ids.results.map((r) => r.card_id)).toEqual(cardsFor("ta", 15).map((c) => c.id));
    const first = ids.results[0];
    expect(first.due_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(reviveCard(first.fsrs_json)).toMatchObject({ cardId: "ta-c01", state: 0 });
  });

  it("respects a lowered newCardsPerDay", async () => {
    await put("/api/settings", { newCardsPerDay: 4 });
    await post("/api/topics/ta/start", { preAnswers: ANSWERS });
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

  it("daily cap is strict even if another intro commits between read and write", async () => {
    const uid = await userId(A);
    const now = new Date("2026-12-14T10:00:00Z");
    await env.DB.batch(
      ["ta", "tb"].map((t, i) =>
        env.DB.prepare(
          "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, ?, ?, ?, '2026-12-13')",
        ).bind(uid, t, `2026-12-13T0${i}:00:00.000Z`, `2026-12-13T0${i}:30:00.000Z`),
      ),
    );
    // Simulate a concurrent request that introduces tb's 15 cards right before our batch runs:
    // this call already read "0 introduced today" and picked ta's 15 cards.
    const rival = cardsFor("tb", 15).map((c) =>
      env.DB.prepare(
        "INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day) VALUES (?, ?, '{}', ?, '2026-12-14')",
      ).bind(uid, c.id, now.toISOString()),
    );
    let raced = false;
    const racing = new Proxy(env.DB, {
      get(target, prop) {
        if (prop === "batch") {
          return async (stmts: D1PreparedStatement[]) => {
            if (!raced) {
              raced = true;
              await target.batch(rival);
            }
            return target.batch(stmts);
          };
        }
        const v = Reflect.get(target, prop, target);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    expect(await introduceNewCards(racing, uid, now)).toBe(0);
    expect(raced).toBe(true);
    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ? AND introduced_day = '2026-12-14'", uid)).toBe(15);
  });

  it("concurrent introduce calls never exceed newCardsPerDay", async () => {
    const uid = await userId(A);
    const now = new Date("2026-12-14T10:00:00Z");
    await env.DB.batch(
      ["ta", "tb"].map((t) =>
        env.DB.prepare(
          "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, ?, '2026-12-13T00:00:00.000Z', '2026-12-13T01:00:00.000Z', '2026-12-13')",
        ).bind(uid, t),
      ),
    );
    const results = await Promise.all([1, 2, 3, 4].map(() => introduceNewCards(env.DB, uid, now)));
    expect(results.reduce((a, b) => a + b, 0)).toBe(15);
    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ?", uid)).toBe(15);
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
  it("GET /api/today returns a plan with one lesson per domain", async () => {
    const before = studyDay(new Date());
    const res = await call("/api/today");
    const after = studyDay(new Date());
    expect(res.status).toBe(200);
    const plan = (await res.json()) as TodayPlan;
    expect([before, after]).toContain(plan.studyDay);
    expect(plan.reviews).toEqual({ due: 0, remainingCap: 150, done: 0 });
    expect(plan.test).toEqual({ remaining: 0 });
    expect(plan.lessons).toEqual([
      {
        domainId: "be",
        domainName: "Backend",
        trackId: "tech",
        trackName: "Kỹ thuật",
        topic: { id: "ta", title: "Title ta", domainName: "Backend" },
        doneForToday: false,
      },
      {
        domainId: "dbs",
        domainName: "Databases",
        trackId: "tech",
        trackName: "Kỹ thuật",
        topic: { id: "da", title: "Title da", domainName: "Databases" },
        doneForToday: false,
      },
      {
        domainId: "jlpt",
        domainName: "JLPT N3",
        trackId: "jp",
        trackName: "Tiếng Nhật",
        topic: { id: "ja", title: "Title ja", domainName: "JLPT N3" },
        doneForToday: false,
      },
    ]);
    expect(plan.pausedNewLessons).toBe(false);
    expect(plan.busy).toBe(false);
    expect(plan.lowRunway).toEqual([
      { domainId: "be", remainingTopics: 3 },
      { domainId: "dbs", remainingTopics: 1 },
      { domainId: "jlpt", remainingTopics: 1 },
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
      const res = await app.request(path, { method, headers: { Origin: "http://localhost" } }, noBypass);
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("next topic per domain: lowest order, skips completed/retired topics and retired domains, started wins", async () => {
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
    expect(plan.lessons.map((l) => l.domainId)).toEqual(["be", "dbs", "jlpt"]);
    expect(plan.lessons[0].topic?.id).toBe("ta");

    await learn(uid, "ta", "2026-12-12T10:00:00Z");
    plan = await getToday(env.DB, uid, day1);
    expect(plan.lessons[0]).toMatchObject({ doneForToday: true, topic: null });

    // completing a be lesson does not use up dbs's lesson
    expect(plan.lessons[1]).toMatchObject({ domainId: "dbs", doneForToday: false, topic: { id: "da", domainName: "Databases" } });

    // next day: be moves on to tb (order 2)
    const day2 = new Date("2026-12-13T10:00:00Z");
    plan = await getToday(env.DB, uid, day2);
    expect(plan.lessons[0]).toMatchObject({ doneForToday: false, topic: { id: "tb", domainName: "Backend" } });
    expect(plan.lowRunway).toContainEqual({ domainId: "be", remainingTopics: 2 });

    // a started-but-incomplete topic wins over the lowest order
    await startTopic(env.DB, uid, "tc", ANSWERS, day2);
    plan = await getToday(env.DB, uid, day2);
    expect(plan.lessons[0].topic?.id).toBe("tc");
  });

  it("skips planned topics for the next lesson and the runway count", async () => {
    const uid = await userId(A);
    const b = fixture();
    // tp0 has the lowest order in tech but is planned; jp keeps only planned topics after ja.
    b.topics.push({ ...topicOf("tp0", "be", 0), preQuestions: [], lessonMd: "", planned: true });
    b.topics.push({ ...topicOf("jp1", "jlpt", 2), preQuestions: [], lessonMd: "", planned: true });
    await seed(b, 2);

    const day1 = new Date("2026-12-12T10:00:00Z");
    let plan = await getToday(env.DB, uid, day1);
    expect(plan.lessons.map((l) => l.topic?.id ?? null)).toEqual(["ta", "da", "ja"]);
    expect(plan.lowRunway).toEqual([
      { domainId: "be", remainingTopics: 3 },
      { domainId: "dbs", remainingTopics: 1 },
      { domainId: "jlpt", remainingTopics: 1 },
    ]);

    // jp: only planned topics left → no lesson proposed, runway counts 0 real topics
    await learn(uid, "ja", "2026-12-12T10:00:00Z");
    plan = await getToday(env.DB, uid, new Date("2026-12-13T10:00:00Z"));
    expect(plan.lessons[2]).toMatchObject({ domainId: "jlpt", topic: null, doneForToday: false });
    expect(plan.lowRunway).toContainEqual({ domainId: "jlpt", remainingTopics: 0 });
  });

  it("planned → real keeps the topic id and the user's progress", async () => {
    const uid = await userId(A);
    const b = fixture();
    b.topics.push({ ...topicOf("tp0", "be", 0), preQuestions: [], lessonMd: "", planned: true, roadmapSummary: "sum" });
    await seed(b, 2);
    // progress recorded against the id (e.g. kept from an earlier real version of this topic)
    await env.DB.prepare(
      "INSERT INTO topic_progress (user_id, topic_id, started_at, pre_answers_json) VALUES (?, 'tp0', '2026-12-11T00:00:00.000Z', '[\"x\",\"y\"]')",
    )
      .bind(uid)
      .run();
    const day = new Date("2026-12-12T10:00:00Z");
    expect((await getToday(env.DB, uid, day)).lessons[0]!.topic?.id).toBe("ta");

    const real = fixture();
    real.topics.push(topicOf("tp0", "be", 0));
    real.cards.push(...cardsFor("tp0", 2));
    await seed(real, 3);

    const row = await env.DB.prepare("SELECT planned, roadmap_summary, lesson_md, retired FROM topics WHERE id = 'tp0'").first();
    expect(row).toEqual({ planned: 0, roadmap_summary: null, lesson_md: "# Lesson tp0", retired: 0 });
    expect(await count("SELECT count(*) AS n FROM topic_progress WHERE topic_id = 'tp0' AND started_at IS NOT NULL")).toBe(1);
    // the started topic now wins Today and can be completed
    expect((await getToday(env.DB, uid, day)).lessons[0]!.topic?.id).toBe("tp0");
    expect(await completeTopic(env.DB, uid, "tp0", day)).toMatchObject({ queued: 0 });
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
    await env.DB.prepare("UPDATE topics SET retired = 1 WHERE id = 'tb'").run();
    await env.DB.batch([
      st("ta-c01", past),
      st("ta-c02", past),
      st("ta-c03", past, 1), // suspended leech
      st("ta-c04", past), // retired card
      st("ta-c05", future),
      st("tb-c01", past), // live card of a retired topic
      log("r1", "2026-12-14"),
      log("r2", "2026-12-15"),
      log("r3", "2026-12-16"),
      log("r4", "2026-12-16"),
    ]);
    const plan = await getToday(env.DB, uid, now);
    expect(plan.reviews).toEqual({ due: 2, remainingCap: 148, done: 2 });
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

  it("POST /api/today/busy → { ok: true } and flags the current study day", async () => {
    const before = studyDay(new Date());
    const res = await post("/api/today/busy");
    const after = studyDay(new Date());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const uid = await userId(A);
    const rows = await env.DB.prepare("SELECT study_day, busy FROM day_flags WHERE user_id = ?")
      .bind(uid)
      .all<{ study_day: string; busy: number }>();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0].busy).toBe(1);
    expect([before, after]).toContain(rows.results[0].study_day);
  });

  it("busy is idempotent, reflected by today, and per user", async () => {
    const [ua, ub] = [await userId(A), await userId(B)];
    const now = new Date("2026-12-14T10:00:00Z");
    await setBusy(env.DB, ua, now);
    await setBusy(env.DB, ua, now);
    const rows = await env.DB.prepare("SELECT study_day, busy FROM day_flags WHERE user_id = ?").bind(ua).all();
    expect(rows.results).toEqual([{ study_day: "2026-12-14", busy: 1 }]);

    const plan = await getToday(env.DB, ua, now);
    expect(plan.busy).toBe(true);
    expect(plan.pauseReason).toBe("busy");
    expect(plan.reviews.remainingCap).toBe(10);
    expect(plan.lessons.every((l) => l.topic === null)).toBe(true);

    expect((await getToday(env.DB, ub, now)).busy).toBe(false);
    // next study day is not busy
    expect((await getToday(env.DB, ua, new Date("2026-12-14T19:00:00Z"))).busy).toBe(false);
  });

  it("busy day introduces no new cards (complete and today); the next day tops up", async () => {
    const uid = await userId(A);
    const now = new Date("2026-12-14T10:00:00Z");
    await setBusy(env.DB, uid, now);
    expect(await learn(uid, "ta", now.toISOString())).toEqual({ introduced: 0, queued: 20 });
    await getToday(env.DB, uid, now);
    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ?", uid)).toBe(0);
    expect(await introduceNewCards(env.DB, uid, now)).toBe(0);

    const next = await getToday(env.DB, uid, new Date("2026-12-15T10:00:00Z"));
    expect(next.busy).toBe(false);
    expect(await count("SELECT count(*) AS n FROM card_state WHERE user_id = ?", uid)).toBe(15);
  });
});

// ---------------------------------------------------------------------------
// Two users
// ---------------------------------------------------------------------------

describe("isolation", () => {
  it("one user's lessons and cards never leak into another's", async () => {
    await post("/api/topics/ta/start", { preAnswers: ["a", "a2"] }, A);
    expect(await (await post("/api/topics/ta/complete", undefined, A)).json()).toEqual({ introduced: 15, queued: 5 });

    const planB = (await (await call("/api/today", {}, B)).json()) as TodayPlan;
    expect(planB.reviews.due).toBe(0);
    expect(planB.pausedNewLessons).toBe(false);
    expect(planB.lessons[0]).toMatchObject({ doneForToday: false, topic: { id: "ta" } });

    const detailB = (await (await call("/api/topics/ta", {}, B)).json()) as TopicDetail;
    expect(detailB.progress).toBeNull();
    expect(detailB.lessonMd).toBeNull();
    expect((await post("/api/topics/ta/complete", undefined, B)).status).toBe(400);

    await post("/api/topics/ta/start", { preAnswers: ["b", "b2"] }, B);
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
