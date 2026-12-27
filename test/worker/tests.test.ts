import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { Card, ContentBundle, Question, Topic } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import { applyReview, newState, reviveCard, serializeCard, storedDueAt } from "../../src/core/fsrs";
import type { FreeAnswerResult, McqAnswerResult, TestQuestion, TodayPlan } from "../../src/core/types";
import app from "../../src/worker/index";
import { updateSettings } from "../../src/worker/services/settings";
import { countTestRemaining, getTestToday, gradeAttempt, submitAnswer } from "../../src/worker/services/tests";
import { getToday, setBusy } from "../../src/worker/services/today";
import { joinSeedCourses } from "./join";

// ---------------------------------------------------------------------------
// Fixture content. Completed days are far in the past so HTTP tests (real clock) see them as
// "completed before today"; anything day-dependent calls the services with the fixed NOW.
// ---------------------------------------------------------------------------

const NOW = new Date("2026-12-11T03:00:00.000Z"); // 12:00 JST, study day 2026-12-11
const TODAY = "2026-12-11";
const FUTURE = "2099-01-01T00:00:00.000Z";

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

const cardsFor = (topic: string, n: number): Card[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `${topic}-c${String(i + 1).padStart(2, "0")}`,
    topic,
    kind: "qa",
    front: `front ${topic} ${i}`,
    back: `back ${topic} ${i}`,
  }));

const mcq = (id: string, topic: string, relatedCards?: string[]): Question => ({
  id,
  topic,
  kind: "mcq",
  prompt: `MCQ prompt ${id}`,
  choices: ["choice A", "choice B", "choice C"],
  answerIndex: 1,
  explanation: `SECRET-EXPLANATION ${id}`,
  ...(relatedCards ? { relatedCards } : {}),
});

const free = (id: string, topic: string, relatedCards?: string[]): Question => ({
  id,
  topic,
  kind: "free",
  prompt: `Free prompt ${id}`,
  modelAnswer: `SECRET-MODEL-ANSWER ${id}`,
  rubric: [`SECRET-RUBRIC ${id} a`, `SECRET-RUBRIC ${id} b`],
  ...(relatedCards ? { relatedCards } : {}),
});

function fixture(retireQuestion?: string): ContentBundle {
  return {
    tracks: [{ id: "tech", name: "Tech", order: 0 }],
    domains: [
      { id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 },
      { id: "jpb", track: "tech", name: "Tiếng Nhật thương mại", order: 2, lessonsPerDay: 0 },
    ],
    topics: [topicOf("ta", "be", 1), topicOf("tb", "be", 2), topicOf("tj", "jpb", 1), topicOf("tx", "be", 3)],
    cards: [...cardsFor("ta", 4), ...cardsFor("tb", 1), ...cardsFor("tj", 1), ...cardsFor("tx", 1)],
    questions: [
      mcq("ta-m1", "ta", ["ta-c01", "ta-c02", "ta-c03", "ta-c04"]), // relatedCards seeded from content
      free("ta-f1", "ta", ["ta-c01", "ta-c02", "ta-c03", "ta-c04"]),
      mcq("tb-m1", "tb"),
      free("tj-f1", "tj"),
      mcq("tx-m1", "tx"), // topic never completed
    ].filter((q) => q.id !== retireQuestion),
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

const post = (path: string, body: unknown, email = A) =>
  call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, email);

async function userId(email: string): Promise<number> {
  const res = await call("/api/me", {}, email);
  return ((await res.json()) as { userId: number }).userId;
}

async function count(sql: string, ...binds: unknown[]): Promise<number> {
  const row = await env.DB.prepare(sql).bind(...binds).first<{ n: number }>();
  return row!.n;
}

/** ta, tb, tj completed long ago (oldest first: ta, tj, tb); tx never completed. */
async function completeTopics(uid: number) {
  const days: [string, string][] = [
    ["ta", "2000-01-01"],
    ["tj", "2000-01-02"],
    ["tb", "2000-01-03"],
  ];
  await env.DB.batch(
    days.map(([topic, day]) =>
      env.DB.prepare(
        "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, ?, ?, ?, ?)",
      ).bind(uid, topic, `${day}T00:00:00.000Z`, `${day}T01:00:00.000Z`, day),
    ),
  );
}

/** Gives the user card_state rows for these cards, due far in the future. */
async function introduce(uid: number, cardIds: string[], suspended = 0) {
  await env.DB.batch(
    await Promise.all(
      cardIds.map(async (id) =>
        env.DB.prepare(
          "INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day, suspended) VALUES (?, ?, ?, ?, ?, ?)",
        ).bind(uid, id, serializeCard(await newState(id, NOW)), FUTURE, "2000-01-01", suspended),
      ),
    ),
  );
}

async function cardRow(uid: number, cardId: string) {
  return env.DB.prepare("SELECT fsrs_json, due_at FROM card_state WHERE user_id = ? AND card_id = ?")
    .bind(uid, cardId)
    .first<{ fsrs_json: string; due_at: string }>();
}

async function questionRow(uid: number, questionId: string) {
  return env.DB.prepare("SELECT fsrs_json, due_at FROM question_state WHERE user_id = ? AND question_id = ?")
    .bind(uid, questionId)
    .first<{ fsrs_json: string; due_at: string }>();
}

async function attemptRow(id: number) {
  return env.DB.prepare("SELECT * FROM test_attempts WHERE id = ?").bind(id).first<Record<string, unknown>>();
}

/** What question_state.due_at should hold: the study-day-rounded due for day-scale intervals (storedDueAt). */
async function expectedDue(questionId: string, rating: 1 | 2 | 3 | 4, now = NOW): Promise<string> {
  return storedDueAt((await applyReview(await newState(questionId, now), rating, now)).card);
}

let seq = 0;
const cid = () => `attempt-${String(++seq).padStart(6, "0")}`;

async function todayQuestions(email = A): Promise<TestQuestion[]> {
  const res = await call("/api/test/today", {}, email);
  expect(res.status).toBe(200);
  return (await res.json()) as TestQuestion[];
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
  await seed();
  await joinSeedCourses(A, B);
});

// ---------------------------------------------------------------------------
// GET /api/test/today
// ---------------------------------------------------------------------------

describe("GET /api/test/today", () => {
  it("serves live questions of completed topics, never-seen ordered by oldest completed topic", async () => {
    await completeTopics(await userId(A));
    const qs = await todayQuestions();
    expect(qs.map((q) => q.questionId)).toEqual(["ta-f1", "ta-m1", "tj-f1", "tb-m1"]);
    expect(qs.find((q) => q.questionId === "ta-m1")).toEqual({
      questionId: "ta-m1",
      kind: "mcq",
      prompt: "MCQ prompt ta-m1",
      choices: ["choice A", "choice B", "choice C"],
      topicTitle: "Title ta",
    });
    expect(qs.find((q) => q.questionId === "ta-f1")).toEqual({
      questionId: "ta-f1",
      kind: "free",
      prompt: "Free prompt ta-f1",
      topicTitle: "Title ta",
    });
  });

  it("never leaks answerIndex, modelAnswer, explanation or rubric", async () => {
    await completeTopics(await userId(A));
    const res = await call("/api/test/today");
    const text = await res.text();
    expect(JSON.parse(text)).toHaveLength(4);
    for (const leak of ["answerIndex", "modelAnswer", "explanation", "rubric", "SECRET", "related"]) {
      expect(text).not.toContain(leak);
    }
  });

  it("is empty with no completed topics, and excludes retired questions", async () => {
    expect(await todayQuestions()).toEqual([]);
    await completeTopics(await userId(A));
    await seed(fixture("ta-m1"), 2);
    expect((await todayQuestions()).map((q) => q.questionId)).not.toContain("ta-m1");
  });

  it("excludes a topic completed today", async () => {
    const uid = await userId(A);
    await env.DB.prepare(
      "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, 'ta', ?, ?, ?)",
    )
      .bind(uid, NOW.toISOString(), NOW.toISOString(), TODAY)
      .run();
    expect(await getTestToday(env.DB, uid, NOW)).toEqual([]);
  });

  it("overdue questions come first; not-yet-due ones are excluded", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    const st = serializeCard(await newState("x", NOW));
    await env.DB.batch([
      env.DB.prepare("INSERT INTO question_state (user_id, question_id, fsrs_json, due_at) VALUES (?, 'tb-m1', ?, ?)").bind(
        uid,
        st,
        "2026-12-10T00:00:00.000Z",
      ),
      env.DB.prepare("INSERT INTO question_state (user_id, question_id, fsrs_json, due_at) VALUES (?, 'ta-m1', ?, ?)").bind(
        uid,
        st,
        "2026-12-11T05:00:00.000Z", // later today → not due at NOW
      ),
    ]);
    expect((await getTestToday(env.DB, uid, NOW)).map((q) => q.questionId)).toEqual(["tb-m1", "ta-f1", "tj-f1"]);
  });

  it("serves at most testSize per study day: answering shrinks it, /api/today test.remaining matches", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await updateSettings(env.DB, uid, { testSize: 2 });
    expect((await getTestToday(env.DB, uid, NOW)).map((q) => q.questionId)).toEqual(["ta-f1", "ta-m1"]);
    expect(await countTestRemaining(env.DB, uid, NOW)).toBe(2);
    expect((await getToday(env.DB, uid, NOW)).test.remaining).toBe(2);

    await submitAnswer(env.DB, uid, { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 1 }, NOW);
    expect((await getTestToday(env.DB, uid, NOW)).map((q) => q.questionId)).toEqual(["ta-f1"]);
    expect((await getToday(env.DB, uid, NOW)).test.remaining).toBe(1);

    await submitAnswer(env.DB, uid, { clientAttemptId: cid(), questionId: "ta-f1", userAnswer: "x" }, NOW);
    expect(await getTestToday(env.DB, uid, NOW)).toEqual([]);
    expect((await getToday(env.DB, uid, NOW)).test.remaining).toBe(0);

    // next study day: a fresh budget of testSize
    const tomorrow = new Date(NOW.getTime() + 86_400_000);
    expect(await getTestToday(env.DB, uid, tomorrow)).toHaveLength(2);
  });

  it("/api/today reports the real test count over HTTP", async () => {
    await completeTopics(await userId(A));
    const plan = (await (await call("/api/today")).json()) as TodayPlan;
    expect(plan.test.remaining).toBe(4);
  });

  it("busy day: no test", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await setBusy(env.DB, uid, NOW);
    expect(await getTestToday(env.DB, uid, NOW)).toEqual([]);
    expect(await countTestRemaining(env.DB, uid, NOW)).toBe(0);
    expect((await getToday(env.DB, uid, NOW)).test.remaining).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// POST /api/test/answer
// ---------------------------------------------------------------------------

describe("POST /api/test/answer (mcq)", () => {
  it("correct → Good: graded and scheduled immediately, related cards untouched", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await introduce(uid, ["ta-c01"]);

    const res = (await submitAnswer(
      env.DB,
      uid,
      { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 1 },
      NOW,
    )) as McqAnswerResult;
    expect(res).toEqual({
      attemptId: expect.any(Number),
      correct: true,
      answerIndex: 1,
      explanation: "SECRET-EXPLANATION ta-m1",
    });
    const qs = await questionRow(uid, "ta-m1");
    expect(qs!.due_at).toBe(await expectedDue("ta-m1", 3));
    expect(reviveCard(qs!.fsrs_json).reps).toBe(1);
    // Day-scale interval: due_at is the due study day's 04:00 JST start; fsrs_json keeps the exact due.
    const exact = reviveCard(qs!.fsrs_json);
    expect(exact.scheduledDays).toBeGreaterThanOrEqual(1);
    expect(qs!.due_at).toMatch(/T19:00:00\.000Z$/);
    expect(qs!.due_at).not.toBe(exact.dueAt.toISOString());
    expect(await attemptRow(res.attemptId)).toMatchObject({
      user_id: uid,
      question_id: "ta-m1",
      study_day: TODAY,
      answered_at: NOW.toISOString(),
      choice_index: 1,
      score: 3,
      grader: "auto",
      user_answer: null,
    });
    expect((await cardRow(uid, "ta-c01"))!.due_at).toBe(FUTURE);
  });

  it("wrong → Again, and each related card (seeded mcq relatedCards) the user has, not suspended, becomes due now", async () => {
    const uid = await userId(A);
    const uidB = await userId(B);
    await completeTopics(uid);
    expect(await env.DB.prepare("SELECT related_card_ids_json AS j FROM questions WHERE id = 'ta-m1'").first("j")).toBe(
      JSON.stringify(["ta-c01", "ta-c02", "ta-c03", "ta-c04"]),
    );
    await introduce(uid, ["ta-c01", "ta-c02"]);
    await introduce(uid, ["ta-c03"], 1); // suspended leech: stays out
    await introduce(uidB, ["ta-c01"]); // other user's state: untouched
    const before = await cardRow(uid, "ta-c01");

    const res = (await submitAnswer(
      env.DB,
      uid,
      { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 2 },
      NOW,
    )) as McqAnswerResult;
    expect(res).toMatchObject({ correct: false, answerIndex: 1, explanation: "SECRET-EXPLANATION ta-m1" });
    expect((await questionRow(uid, "ta-m1"))!.due_at).toBe(await expectedDue("ta-m1", 1));
    expect(await attemptRow(res.attemptId)).toMatchObject({ choice_index: 2, score: 0, grader: "auto" });

    for (const id of ["ta-c01", "ta-c02"]) expect((await cardRow(uid, id))!.due_at).toBe(NOW.toISOString());
    expect((await cardRow(uid, "ta-c01"))!.fsrs_json).toBe(before!.fsrs_json); // FSRS state untouched
    expect((await cardRow(uid, "ta-c03"))!.due_at).toBe(FUTURE);
    expect(await cardRow(uid, "ta-c04")).toBeNull(); // no state → nothing created
    expect((await cardRow(uidB, "ta-c01"))!.due_at).toBe(FUTURE);
    expect(await count("SELECT COUNT(*) AS n FROM review_log")).toBe(0);
  });

  it("over HTTP: response shape; the question is not re-served today", async () => {
    await completeTopics(await userId(A));
    const res = await post("/api/test/answer", { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 0 });
    expect(res.status).toBe(200);
    const body = (await res.json()) as McqAnswerResult;
    expect(Object.keys(body).sort()).toEqual(["answerIndex", "attemptId", "correct", "explanation"]);
    expect(body.correct).toBe(false);
    expect((await todayQuestions()).map((q) => q.questionId)).not.toContain("ta-m1");
  });

  it("answering the same question again today with a new client id → 409", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await submitAnswer(env.DB, uid, { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 1 }, NOW);
    await expect(
      submitAnswer(env.DB, uid, { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 1 }, NOW),
    ).rejects.toMatchObject({ status: 409, message: "already_answered" });
    expect(await count("SELECT COUNT(*) AS n FROM test_attempts")).toBe(1);
    expect(reviveCard((await questionRow(uid, "ta-m1"))!.fsrs_json).reps).toBe(1);
  });

  it("a later study day reviews the existing question_state", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await submitAnswer(env.DB, uid, { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 1 }, NOW);
    const later = new Date(NOW.getTime() + 30 * 86_400_000);
    await submitAnswer(env.DB, uid, { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 1 }, later);
    expect(reviveCard((await questionRow(uid, "ta-m1"))!.fsrs_json).reps).toBe(2);
  });

  it.each([
    [{ questionId: "ta-m1" }, 400], // mcq without choiceIndex
    [{ questionId: "ta-m1", choiceIndex: 3 }, 400], // out of range
    [{ questionId: "ta-m1", choiceIndex: -1 }, 400],
    [{ questionId: "ta-m1", choiceIndex: 1.5 }, 400],
    [{ questionId: "ta-f1" }, 400], // free without answer
    [{ questionId: "ta-f1", userAnswer: "   " }, 400],
    [{ questionId: "ta-f1", userAnswer: "x".repeat(5001) }, 400],
    [{ questionId: "ta-m1", choiceIndex: 1, extra: true }, 400],
    [{ questionId: "nope", choiceIndex: 1 }, 404],
    [{ questionId: "tx-m1", choiceIndex: 1 }, 404], // topic not completed
  ])("rejects %j with %i", async (partial, status) => {
    await completeTopics(await userId(A));
    const res = await post("/api/test/answer", { clientAttemptId: cid(), ...partial });
    expect(res.status).toBe(status);
    expect(await res.json()).toHaveProperty("error");
    expect(await count("SELECT COUNT(*) AS n FROM test_attempts")).toBe(0);
  });

  it.each([["short"], ["x".repeat(65)]])("rejects clientAttemptId %j", async (clientAttemptId) => {
    await completeTopics(await userId(A));
    expect((await post("/api/test/answer", { clientAttemptId, questionId: "ta-m1", choiceIndex: 1 })).status).toBe(400);
  });

  it("409 not_due for a topic completed today (same eligibility as the picker)", async () => {
    const uid = await userId(A);
    await env.DB.prepare(
      "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, 'ta', ?, ?, ?)",
    )
      .bind(uid, NOW.toISOString(), NOW.toISOString(), TODAY)
      .run();
    await expect(
      submitAnswer(env.DB, uid, { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 1 }, NOW),
    ).rejects.toMatchObject({ status: 409, message: "not_due" });
    // the next study day it is eligible
    const tomorrow = new Date(NOW.getTime() + 86_400_000);
    await submitAnswer(env.DB, uid, { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 1 }, tomorrow);
  });

  it("409 not_due for a question whose question_state is not due yet; due exactly now is fine", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    const st = serializeCard(await newState("x", NOW));
    await env.DB.batch([
      env.DB.prepare("INSERT INTO question_state (user_id, question_id, fsrs_json, due_at) VALUES (?, 'ta-m1', ?, ?)").bind(
        uid,
        st,
        new Date(NOW.getTime() + 1).toISOString(),
      ),
      env.DB.prepare("INSERT INTO question_state (user_id, question_id, fsrs_json, due_at) VALUES (?, 'tb-m1', ?, ?)").bind(
        uid,
        st,
        NOW.toISOString(),
      ),
    ]);
    await expect(
      submitAnswer(env.DB, uid, { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 1 }, NOW),
    ).rejects.toMatchObject({ status: 409, message: "not_due" });
    expect(await count("SELECT COUNT(*) AS n FROM test_attempts")).toBe(0);
    await submitAnswer(env.DB, uid, { clientAttemptId: cid(), questionId: "tb-m1", choiceIndex: 1 }, NOW);
    expect(await count("SELECT COUNT(*) AS n FROM test_attempts")).toBe(1);
  });

  it("over HTTP: not-due answer → 409 { error: not_due }", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await env.DB.prepare("INSERT INTO question_state (user_id, question_id, fsrs_json, due_at) VALUES (?, 'ta-m1', ?, ?)")
      .bind(uid, serializeCard(await newState("x", NOW)), FUTURE)
      .run();
    const res = await post("/api/test/answer", { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 1 });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "not_due" });
  });

  it("404 for a retired question", async () => {
    await completeTopics(await userId(A));
    await seed(fixture("ta-m1"), 2);
    expect((await post("/api/test/answer", { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 1 })).status).toBe(
      404,
    );
  });
});

describe("POST /api/test/answer (free)", () => {
  it("returns model answer, rubric and a domain-aware grading prompt; no question_state yet", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    const res = await post("/api/test/answer", {
      clientAttemptId: cid(),
      questionId: "ta-f1",
      userAnswer: "Vì nó được sắp xếp",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as FreeAnswerResult;
    expect(Object.keys(body).sort()).toEqual(["attemptId", "gradingPrompt", "modelAnswer", "rubric"]);
    expect(body.modelAnswer).toBe("SECRET-MODEL-ANSWER ta-f1");
    expect(body.rubric).toEqual(["SECRET-RUBRIC ta-f1 a", "SECRET-RUBRIC ta-f1 b"]);
    expect(body.gradingPrompt).toContain("Free prompt ta-f1");
    expect(body.gradingPrompt).toContain("Vì nó được sắp xếp");
    expect(body.gradingPrompt).toContain("strict examiner of Backend");
    expect(body.gradingPrompt).toContain("SCORE: <0-3>/3");

    expect(await questionRow(uid, "ta-f1")).toBeNull();
    expect(await attemptRow(body.attemptId)).toMatchObject({
      question_id: "ta-f1",
      user_answer: "Vì nó được sắp xếp",
      score: null,
      grader: null,
      choice_index: null,
    });
    // answered (even ungraded) → not re-served today
    expect((await todayQuestions()).map((q) => q.questionId)).not.toContain("ta-f1");
  });

  it("uses the question's own domain name in the prompt", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    const res = (await submitAnswer(
      env.DB,
      uid,
      { clientAttemptId: cid(), questionId: "tj-f1", userAnswer: "はい" },
      NOW,
    )) as FreeAnswerResult;
    expect(res.gradingPrompt).toContain("strict examiner of Tiếng Nhật thương mại");
    expect(res.gradingPrompt).not.toContain("backend");
  });
});

// ---------------------------------------------------------------------------
// POST /api/test/grade
// ---------------------------------------------------------------------------

describe("POST /api/test/grade", () => {
  async function answerFree(uid: number, clientAttemptId = cid()) {
    const res = (await submitAnswer(
      env.DB,
      uid,
      { clientAttemptId, questionId: "ta-f1", userAnswer: "my answer" },
      NOW,
    )) as FreeAnswerResult;
    return res.attemptId;
  }

  it("score 1 → Hard, related cards due now; attempt stores score, grader, note", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await introduce(uid, ["ta-c01", "ta-c02"]);
    const attemptId = await answerFree(uid);
    const gradedAt = new Date(NOW.getTime() + 60_000);

    expect(await gradeAttempt(env.DB, uid, { attemptId, score: 1, grader: "claude", note: "isolation level" }, gradedAt)).toEqual({
      ok: true,
    });
    expect((await questionRow(uid, "ta-f1"))!.due_at).toBe(await expectedDue("ta-f1", 2, gradedAt));
    for (const id of ["ta-c01", "ta-c02"]) expect((await cardRow(uid, id))!.due_at).toBe(gradedAt.toISOString());
    expect(await attemptRow(attemptId)).toMatchObject({ score: 1, grader: "claude", note: "isolation level" });
  });

  it("score 0 → Again, related cards due now", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await introduce(uid, ["ta-c01"]);
    const attemptId = await answerFree(uid);
    await gradeAttempt(env.DB, uid, { attemptId, score: 0, grader: "self" }, NOW);
    expect((await questionRow(uid, "ta-f1"))!.due_at).toBe(await expectedDue("ta-f1", 1));
    expect((await cardRow(uid, "ta-c01"))!.due_at).toBe(NOW.toISOString());
  });

  it("score 3 → Easy, related cards untouched", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await introduce(uid, ["ta-c01", "ta-c02"]);
    const attemptId = await answerFree(uid);
    await gradeAttempt(env.DB, uid, { attemptId, score: 3, grader: "self" }, NOW);
    expect((await questionRow(uid, "ta-f1"))!.due_at).toBe(await expectedDue("ta-f1", 4));
    for (const id of ["ta-c01", "ta-c02"]) expect((await cardRow(uid, id))!.due_at).toBe(FUTURE);
    expect(await attemptRow(attemptId)).toMatchObject({ score: 3, grader: "self", note: null });
  });

  it("score 2 → Good, related cards untouched", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await introduce(uid, ["ta-c01"]);
    const attemptId = await answerFree(uid);
    await gradeAttempt(env.DB, uid, { attemptId, score: 2, grader: "self" }, NOW);
    expect((await questionRow(uid, "ta-f1"))!.due_at).toBe(await expectedDue("ta-f1", 3));
    expect((await cardRow(uid, "ta-c01"))!.due_at).toBe(FUTURE);
  });

  it("over HTTP: { ok: true }; grading again → 409 already_graded without touching state", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    const ans = (await (
      await post("/api/test/answer", { clientAttemptId: cid(), questionId: "ta-f1", userAnswer: "a" })
    ).json()) as FreeAnswerResult;
    const g1 = await post("/api/test/grade", { attemptId: ans.attemptId, score: 2, grader: "claude", note: "ok" });
    expect(g1.status).toBe(200);
    expect(await g1.json()).toEqual({ ok: true });
    const state = await questionRow(uid, "ta-f1");

    const g2 = await post("/api/test/grade", { attemptId: ans.attemptId, score: 0, grader: "self" });
    expect(g2.status).toBe(409);
    expect(await g2.json()).toEqual({ error: "already_graded" });
    expect(await questionRow(uid, "ta-f1")).toEqual(state);
    expect(await attemptRow(ans.attemptId)).toMatchObject({ score: 2, grader: "claude", note: "ok" });
  });

  it("a scheduling failure (corrupt question_state) leaves the attempt ungraded and re-gradable", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await introduce(uid, ["ta-c01"]);
    const attemptId = await answerFree(uid);
    await env.DB.prepare("INSERT INTO question_state (user_id, question_id, fsrs_json, due_at) VALUES (?, 'ta-f1', ?, ?)")
      .bind(uid, "{not json", FUTURE)
      .run();

    await expect(gradeAttempt(env.DB, uid, { attemptId, score: 0, grader: "self" }, NOW)).rejects.toThrow();
    expect(await attemptRow(attemptId)).toMatchObject({ score: null, grader: null, note: null });
    expect((await cardRow(uid, "ta-c01"))!.due_at).toBe(FUTURE);

    await env.DB.prepare("DELETE FROM question_state WHERE user_id = ?").bind(uid).run();
    expect(await gradeAttempt(env.DB, uid, { attemptId, score: 0, grader: "self" }, NOW)).toEqual({ ok: true });
    expect(await attemptRow(attemptId)).toMatchObject({ score: 0, grader: "self" });
    expect((await questionRow(uid, "ta-f1"))!.due_at).toBe(await expectedDue("ta-f1", 1));
    expect((await cardRow(uid, "ta-c01"))!.due_at).toBe(NOW.toISOString());
  });

  it("a failing write inside the grade batch rolls everything back; a retry succeeds", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await introduce(uid, ["ta-c01"]);
    const attemptId = await answerFree(uid);
    await env.DB.prepare(
      "CREATE TRIGGER fail_card_state BEFORE UPDATE ON card_state BEGIN SELECT RAISE(ABORT, 'injected failure'); END",
    ).run();
    try {
      await expect(gradeAttempt(env.DB, uid, { attemptId, score: 1, grader: "claude", note: "n" }, NOW)).rejects.toThrow();
    } finally {
      await env.DB.prepare("DROP TRIGGER IF EXISTS fail_card_state").run();
    }
    expect(await attemptRow(attemptId)).toMatchObject({ score: null, grader: null, note: null });
    expect(await questionRow(uid, "ta-f1")).toBeNull();
    expect((await cardRow(uid, "ta-c01"))!.due_at).toBe(FUTURE);

    expect(await gradeAttempt(env.DB, uid, { attemptId, score: 1, grader: "claude", note: "n" }, NOW)).toEqual({ ok: true });
    expect(await attemptRow(attemptId)).toMatchObject({ score: 1, grader: "claude", note: "n" });
    expect((await questionRow(uid, "ta-f1"))!.due_at).toBe(await expectedDue("ta-f1", 2));
    expect((await cardRow(uid, "ta-c01"))!.due_at).toBe(NOW.toISOString());
  });

  it("two concurrent grades → exactly one succeeds, question_state advanced once", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    await introduce(uid, ["ta-c01"]);
    const attemptId = await answerFree(uid);
    const [g1, g2] = await Promise.all([
      post("/api/test/grade", { attemptId, score: 3, grader: "self" }),
      post("/api/test/grade", { attemptId, score: 0, grader: "claude" }),
    ]);
    expect([g1.status, g2.status].sort()).toEqual([200, 409]);
    const loser = g1.status === 409 ? g1 : g2;
    expect(await loser.json()).toEqual({ error: "already_graded" });
    const winnerScore = g1.status === 200 ? 3 : 0;

    expect(await attemptRow(attemptId)).toMatchObject({ score: winnerScore });
    const qs = await questionRow(uid, "ta-f1");
    expect(reviveCard(qs!.fsrs_json).reps).toBe(1);
    // related cards follow the winner only
    expect((await cardRow(uid, "ta-c01"))!.due_at === FUTURE).toBe(winnerScore === 3);
  });

  it("404 for an mcq attempt, an unknown attempt, or another user's attempt", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    const m = (await submitAnswer(
      env.DB,
      uid,
      { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 1 },
      NOW,
    )) as McqAnswerResult;
    expect((await post("/api/test/grade", { attemptId: m.attemptId, score: 2, grader: "self" })).status).toBe(404);
    expect((await post("/api/test/grade", { attemptId: 999_999, score: 2, grader: "self" })).status).toBe(404);

    const freeId = await answerFree(uid);
    const res = await post("/api/test/grade", { attemptId: freeId, score: 0, grader: "self" }, B);
    expect(res.status).toBe(404);
    expect(await res.json()).toHaveProperty("error");
    expect(await attemptRow(freeId)).toMatchObject({ score: null });
  });

  it.each([
    [{ score: 4, grader: "self" }],
    [{ score: -1, grader: "self" }],
    [{ score: 1.5, grader: "self" }],
    [{ score: "2", grader: "self" }],
    [{ score: 2, grader: "auto" }],
    [{ score: 2, grader: "self", note: "x".repeat(1001) }],
    [{ score: 2 }],
  ])("rejects %j with 400", async (partial) => {
    const uid = await userId(A);
    await completeTopics(uid);
    const attemptId = await answerFree(uid);
    const res = await post("/api/test/grade", { attemptId, ...partial });
    expect(res.status).toBe(400);
    expect(await attemptRow(attemptId)).toMatchObject({ score: null });
  });
});

// ---------------------------------------------------------------------------
// Idempotency + isolation
// ---------------------------------------------------------------------------

describe("idempotency", () => {
  it("duplicate clientAttemptId → same attemptId and response, one row, state advanced once", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    const body = { clientAttemptId: "dup-attempt-1", questionId: "ta-m1", choiceIndex: 2 };
    const r1 = await post("/api/test/answer", body);
    const r2 = await post("/api/test/answer", body);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual(await r1.json());
    expect(await count("SELECT COUNT(*) AS n FROM test_attempts")).toBe(1);
    expect(reviveCard((await questionRow(uid, "ta-m1"))!.fsrs_json).reps).toBe(1);
  });

  it("duplicate free answer → same attemptId and grading prompt", async () => {
    await completeTopics(await userId(A));
    const body = { clientAttemptId: "dup-attempt-2", questionId: "ta-f1", userAnswer: "same" };
    const r1 = (await (await post("/api/test/answer", body)).json()) as FreeAnswerResult;
    const r2 = (await (await post("/api/test/answer", { ...body, userAnswer: "changed" })).json()) as FreeAnswerResult;
    expect(r2).toEqual(r1);
    expect(r2.gradingPrompt).toContain("same");
    expect(await count("SELECT COUNT(*) AS n FROM test_attempts")).toBe(1);
  });

  it("concurrent identical posts → one row, both succeed with the same response", async () => {
    const uid = await userId(A);
    await completeTopics(uid);
    const body = { clientAttemptId: "race-attempt-1", questionId: "tb-m1", choiceIndex: 1 };
    const [r1, r2] = await Promise.all([post("/api/test/answer", body), post("/api/test/answer", body)]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual(await r1.json());
    expect(await count("SELECT COUNT(*) AS n FROM test_attempts")).toBe(1);
    expect(reviveCard((await questionRow(uid, "tb-m1"))!.fsrs_json).reps).toBe(1);
  });

  it("another user's clientAttemptId → 409 without touching state", async () => {
    await completeTopics(await userId(A));
    const uidB = await userId(B);
    await completeTopics(uidB);
    expect((await post("/api/test/answer", { clientAttemptId: "shared-att-1", questionId: "ta-m1", choiceIndex: 1 }, A)).status).toBe(
      200,
    );
    const res = await post("/api/test/answer", { clientAttemptId: "shared-att-1", questionId: "ta-m1", choiceIndex: 1 }, B);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "conflict" });
    expect(await questionRow(uidB, "ta-m1")).toBeNull();
    expect(await count("SELECT COUNT(*) AS n FROM test_attempts WHERE user_id = ?", uidB)).toBe(0);
  });
});

describe("multi-user isolation", () => {
  it("user A's answers and grades do not affect user B's test, today count, or card states", async () => {
    const uidA = await userId(A);
    const uidB = await userId(B);
    await completeTopics(uidA);
    await completeTopics(uidB);
    await introduce(uidA, ["ta-c01"]);
    await introduce(uidB, ["ta-c01"]);
    const testB0 = await todayQuestions(B);
    const todayB0 = (await (await call("/api/today", {}, B)).json()) as TodayPlan;

    expect((await post("/api/test/answer", { clientAttemptId: cid(), questionId: "ta-m1", choiceIndex: 0 }, A)).status).toBe(200);
    const f = (await (
      await post("/api/test/answer", { clientAttemptId: cid(), questionId: "ta-f1", userAnswer: "x" }, A)
    ).json()) as FreeAnswerResult;
    expect((await post("/api/test/grade", { attemptId: f.attemptId, score: 0, grader: "self" }, A)).status).toBe(200);

    expect(await todayQuestions(B)).toEqual(testB0);
    expect(((await (await call("/api/today", {}, B)).json()) as TodayPlan).test).toEqual(todayB0.test);
    expect(await count("SELECT COUNT(*) AS n FROM question_state WHERE user_id = ?", uidB)).toBe(0);
    expect((await cardRow(uidB, "ta-c01"))!.due_at).toBe(FUTURE);
    expect((await todayQuestions(A)).map((q) => q.questionId)).toEqual(["tj-f1", "tb-m1"]);
  });
});
