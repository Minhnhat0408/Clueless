import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { Card, ContentBundle, Topic } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import { dayStartUtc, studyDay } from "../../src/core/day";
import { reviveCard, serializeCard } from "../../src/core/fsrs";
import type { FsrsCard, TodayPlan } from "../../src/core/types";
import app from "../../src/worker/index";
import { getReviewQueue, type ReviewCard, submitReview } from "../../src/worker/services/review";
import { joinSeedCourses } from "./join";

// ---------------------------------------------------------------------------
// Fixture content: topic "ta" has 20 cards (> default newCardsPerDay 15), "tb" 3.
// ---------------------------------------------------------------------------

const topicOf = (id: string, order: number): Topic => ({
  id,
  domain: "be",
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
    ...(i === 0 ? { extra: "hint" } : {}),
  }));

function fixture(retireCard?: string): ContentBundle {
  return {
    tracks: [{ id: "tech", name: "Tech", order: 0 }],
    domains: [{ id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 }],
    topics: [topicOf("ta", 1), topicOf("tb", 2)],
    cards: [...cardsFor("ta", 20), ...cardsFor("tb", 3)].filter((c) => c.id !== retireCard),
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

/** Learn a topic through the API (introduces up to newCardsPerDay cards, due now). */
async function learn(topicId: string, email = A) {
  expect((await post(`/api/topics/${topicId}/start`, { preAnswers: ["?"] }, email)).status).toBe(200);
  expect((await post(`/api/topics/${topicId}/complete`, {}, email)).status).toBe(200);
}

async function queue(email = A, query = ""): Promise<ReviewCard[]> {
  const res = await call(`/api/review/queue${query}`, {}, email);
  expect(res.status).toBe(200);
  return (await res.json()) as ReviewCard[];
}

let seq = 0;
const rid = () => `review-${String(++seq).padStart(6, "0")}`;

const review = (cardId: string, rating: number, clientReviewId = rid(), email = A) =>
  post("/api/review", { clientReviewId, cardId, rating, durationMs: 1234 }, email);

async function stateOf(uid: number, cardId: string) {
  const row = await env.DB.prepare("SELECT fsrs_json, due_at, suspended FROM card_state WHERE user_id = ? AND card_id = ?")
    .bind(uid, cardId)
    .first<{ fsrs_json: string; due_at: string; suspended: number }>();
  return row!;
}

/** Overwrite a card's FSRS state with a mature Review-state card that has `lapses` lapses, due now. */
async function makeMature(uid: number, cardId: string, lapses: number) {
  const now = new Date();
  const base = reviveCard((await stateOf(uid, cardId)).fsrs_json);
  const card: FsrsCard = {
    ...base,
    state: 2,
    scheduleStatus: "review",
    stability: 10,
    stabilityFast: 8,
    difficulty: 5,
    reps: 10,
    lapses,
    dueAt: now,
    lastReviewAt: new Date(now.getTime() - 10 * 86_400_000),
    scheduledDays: 10,
  };
  await env.DB.prepare("UPDATE card_state SET fsrs_json = ?, due_at = ? WHERE user_id = ? AND card_id = ?")
    .bind(serializeCard(card), now.toISOString(), uid, cardId)
    .run();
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
    "card_flags",
    "user_domains",
  ];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await seed();
  await joinSeedCourses(A, B);
});

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

describe("GET /api/review/queue", () => {
  it("returns due cards ordered by due_at with content and interval previews", async () => {
    await learn("ta");
    const q = await queue();
    expect(q).toHaveLength(15);
    expect(q[0]).toMatchObject({
      cardId: "ta-c01",
      kind: "qa",
      front: "front ta 0",
      back: "back ta 0",
      extra: "hint",
      topicId: "ta",
      topicTitle: "Title ta",
      domainName: "Backend",
    });
    expect(q[1]).not.toHaveProperty("extra");
    expect(Object.keys(q[0]!.intervals).sort()).toEqual(["1", "2", "3", "4"]);
    expect(q.map((c) => c.cardId)).toEqual([...q.map((c) => c.cardId)].sort());
  });

  it("respects ?limit and rejects a bad limit with 400", async () => {
    await learn("ta");
    expect(await queue(A, "?limit=3")).toHaveLength(3);
    for (const bad of ["0", "101", "abc", "1.5"]) {
      const res = await call(`/api/review/queue?limit=${bad}`);
      expect(res.status, bad).toBe(400);
      expect(await res.json()).toHaveProperty("error");
    }
  });

  it("excludes a retired card even if due", async () => {
    await learn("ta");
    await seed(fixture("ta-c01"), 2);
    const ids = (await queue()).map((c) => c.cardId);
    expect(ids).toHaveLength(14);
    expect(ids).not.toContain("ta-c01");
  });

  it("is empty when maxReviewsPerDay=2 and 2 reviews were done today", async () => {
    await learn("ta");
    const put = await call("/api/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ maxReviewsPerDay: 2 }),
    });
    expect(put.status).toBe(200);
    expect(await queue()).toHaveLength(2);
    expect((await review("ta-c01", 3)).status).toBe(200);
    expect(await queue()).toHaveLength(1);
    expect((await review("ta-c02", 3)).status).toBe(200);
    expect(await queue()).toEqual([]);
    // the cap only limits what the queue serves; rating is still accepted
    expect((await review("ta-c03", 3)).status).toBe(200);
  });

  it("busy day caps the day's total at 10 reviews", async () => {
    await learn("ta");
    expect((await post("/api/today/busy", {})).status).toBe(200);
    expect(await queue()).toHaveLength(10);
    for (const id of ["ta-c01", "ta-c02", "ta-c03"]) expect((await review(id, 3)).status).toBe(200);
    expect(await queue()).toHaveLength(7);
  });
});

// ---------------------------------------------------------------------------
// Rating
// ---------------------------------------------------------------------------

describe("POST /api/review", () => {
  it("rating Good moves due_at forward and writes one review_log with study_day", async () => {
    await learn("ta");
    const uid = await userId(A);
    const before = await stateOf(uid, "ta-c01");
    const t0 = Date.now();
    const res = await review("ta-c01", 3, "client-good-1");
    const t1 = Date.now();
    expect(res.status).toBe(200);
    const { nextDueAt } = (await res.json()) as { nextDueAt: string };
    const after = await stateOf(uid, "ta-c01");
    expect(after.due_at).toBe(nextDueAt);
    expect(Date.parse(nextDueAt)).toBeGreaterThan(Date.parse(before.due_at));
    expect(reviveCard(after.fsrs_json).reps).toBe(1);

    const logs = await env.DB.prepare("SELECT * FROM review_log WHERE user_id = ?").bind(uid).all();
    expect(logs.results).toHaveLength(1);
    // Derive the study day from the stored review time (not the clock now): no 04:00 JST rollover race.
    const reviewedAt = new Date(logs.results[0]!.reviewed_at as string);
    expect(reviewedAt.getTime()).toBeGreaterThanOrEqual(t0);
    expect(reviewedAt.getTime()).toBeLessThanOrEqual(t1);
    expect(logs.results[0]).toMatchObject({
      client_review_id: "client-good-1",
      card_id: "ta-c01",
      rating: 3,
      study_day: studyDay(reviewedAt),
      duration_ms: 1234,
    });
    expect(JSON.parse(logs.results[0]!.revlog_json as string)).toMatchObject({ rating: 3, nextDueAt });
    // reviewed card leaves the queue
    expect((await queue()).map((c) => c.cardId)).not.toContain("ta-c01");
  });

  it("a day-scale interval is stored due at the start of its study day; fsrs_json keeps the exact due", async () => {
    await learn("ta");
    const uid = await userId(A);
    await makeMature(uid, "ta-c03", 0);
    const now = new Date(Date.now() + 60_000);
    const res = await submitReview(env.DB, uid, { clientReviewId: "day-round-1", cardId: "ta-c03", rating: 3, durationMs: 1 }, now);
    const st = await stateOf(uid, "ta-c03");
    const exact = reviveCard(st.fsrs_json);
    expect(exact.scheduledDays).toBeGreaterThanOrEqual(1);
    expect(st.due_at).toBe(dayStartUtc(studyDay(exact.dueAt)).toISOString());
    expect(st.due_at).toMatch(/T19:00:00\.000Z$/);
    expect(Date.parse(st.due_at)).toBeLessThanOrEqual(exact.dueAt.getTime());
    // The answer and its replay report what was stored.
    expect(res.nextDueAt).toBe(st.due_at);
    expect(await submitReview(env.DB, uid, { clientReviewId: "day-round-1", cardId: "ta-c03", rating: 3, durationMs: 1 }, now)).toEqual(res);
  });

  it("Again (sub-day learning step) keeps the exact due instant", async () => {
    await learn("ta");
    const uid = await userId(A);
    const now = new Date(Date.now() + 60_000);
    const res = await submitReview(env.DB, uid, { clientReviewId: "again-exact1", cardId: "ta-c04", rating: 1, durationMs: 1 }, now);
    const st = await stateOf(uid, "ta-c04");
    const exact = reviveCard(st.fsrs_json);
    expect(exact.scheduledDays).toBeLessThan(1);
    expect(st.due_at).toBe(exact.dueAt.toISOString());
    expect(res.nextDueAt).toBe(st.due_at);
    expect(Date.parse(st.due_at) - now.getTime()).toBeLessThan(86_400_000);
  });

  it("same clientReviewId twice → one log, identical nextDueAt, state advanced once", async () => {
    await learn("ta");
    const uid = await userId(A);
    const r1 = await review("ta-c01", 3, "dup-000001");
    const r2 = await review("ta-c01", 3, "dup-000001");
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual(await r1.json());
    expect(await count("SELECT COUNT(*) AS n FROM review_log WHERE user_id = ?", uid)).toBe(1);
    expect(reviveCard((await stateOf(uid, "ta-c01")).fsrs_json).reps).toBe(1);
  });

  it("concurrent identical posts → one log, both succeed with the same nextDueAt", async () => {
    await learn("ta");
    const uid = await userId(A);
    const [r1, r2] = await Promise.all([review("ta-c02", 3, "race-000001"), review("ta-c02", 3, "race-000001")]);
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(await r2.json()).toEqual(await r1.json());
    expect(await count("SELECT COUNT(*) AS n FROM review_log WHERE user_id = ?", uid)).toBe(1);
    expect(reviveCard((await stateOf(uid, "ta-c02")).fsrs_json).reps).toBe(1);
  });

  it("replay returns the stored nextDueAt even after the card was reviewed again", async () => {
    await learn("ta");
    const first = (await (await review("ta-c01", 1, "replay-0001")).json()) as { nextDueAt: string };
    const uid = await userId(A);
    await env.DB.prepare("UPDATE card_state SET due_at = ? WHERE user_id = ? AND card_id = ?")
      .bind(new Date().toISOString(), uid, "ta-c01")
      .run();
    expect((await review("ta-c01", 3, "replay-0002")).status).toBe(200);
    const again = await review("ta-c01", 1, "replay-0001");
    expect(await again.json()).toEqual(first);
  });

  it("leech: reaching 6 lapses suspends the card and removes it from the queue", async () => {
    await learn("ta");
    const uid = await userId(A);
    await makeMature(uid, "ta-c01", 5);
    expect((await queue()).map((c) => c.cardId)).toContain("ta-c01");
    const res = await review("ta-c01", 1, "leech-00001");
    expect(res.status).toBe(200);
    const st = await stateOf(uid, "ta-c01");
    expect(reviveCard(st.fsrs_json).lapses).toBe(6);
    expect(st.suspended).toBe(1);
    const later = new Date(Date.now() + 30 * 86_400_000);
    expect((await getReviewQueue(env.DB, uid, later, 100)).map((c) => c.cardId)).not.toContain("ta-c01");

    // replay of the suspending review still returns the stored result, not 409
    const replay = await review("ta-c01", 1, "leech-00001");
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(await res.clone().json());
    // a new review of a suspended card is refused
    const fresh = await review("ta-c01", 3, "leech-00002");
    expect(fresh.status).toBe(409);
    expect(await fresh.json()).toEqual({ error: "suspended" });
  });

  it("leech: 5 lapses stays in the queue", async () => {
    await learn("ta");
    const uid = await userId(A);
    await makeMature(uid, "ta-c01", 4);
    expect((await review("ta-c01", 1, "leech-00003")).status).toBe(200);
    const st = await stateOf(uid, "ta-c01");
    expect(reviveCard(st.fsrs_json).lapses).toBe(5);
    expect(st.suspended).toBe(0);
    const later = new Date(Date.now() + 86_400_000);
    expect((await getReviewQueue(env.DB, uid, later, 100)).map((c) => c.cardId)).toContain("ta-c01");
  });

  it("404 for a card the user has no state for, an unknown card, or a retired card", async () => {
    await learn("ta");
    expect((await review("tb-c01", 3)).status).toBe(404); // exists, not introduced
    expect((await review("nope", 3)).status).toBe(404);
    await seed(fixture("ta-c05"), 2);
    const res = await review("ta-c05", 3);
    expect(res.status).toBe(404);
    expect(await res.json()).toHaveProperty("error");
  });

  it.each([
    [{ clientReviewId: "short", cardId: "ta-c01", rating: 3, durationMs: 0 }],
    [{ clientReviewId: "x".repeat(65), cardId: "ta-c01", rating: 3, durationMs: 0 }],
    [{ clientReviewId: "valid-0001", cardId: "ta-c01", rating: 5, durationMs: 0 }],
    [{ clientReviewId: "valid-0001", cardId: "ta-c01", rating: 0, durationMs: 0 }],
    [{ clientReviewId: "valid-0001", cardId: "ta-c01", rating: "3", durationMs: 0 }],
    [{ clientReviewId: "valid-0001", cardId: "ta-c01", rating: 3, durationMs: -1 }],
    [{ clientReviewId: "valid-0001", cardId: "ta-c01", rating: 3, durationMs: 3_600_001 }],
    [{ clientReviewId: "valid-0001", cardId: "ta-c01", rating: 3, durationMs: 1.5 }],
    [{ clientReviewId: "valid-0001", rating: 3, durationMs: 0 }],
  ])("rejects %j with 400", async (body) => {
    await learn("ta");
    const res = await post("/api/review", body);
    expect(res.status).toBe(400);
    expect(await res.json()).toHaveProperty("error");
  });
});

// ---------------------------------------------------------------------------
// Flags
// ---------------------------------------------------------------------------

describe("POST /api/review/undo", () => {
  const undo = (clientReviewId: string, email = A) => post("/api/review/undo", { clientReviewId }, email);

  /** Same card state, ignoring key order of the stored JSON. */
  const sameCard = (a: string, b: string) => expect(reviveCard(a)).toEqual(reviveCard(b));

  it("puts the card back exactly as before the rating, deletes the log, and the card is due again", async () => {
    await learn("ta");
    const uid = await userId(A);
    const before = await stateOf(uid, "ta-c01");
    expect((await review("ta-c01", 3, "undo-good-1")).status).toBe(200);

    const res = await undo("undo-good-1");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const after = await stateOf(uid, "ta-c01");
    sameCard(after.fsrs_json, before.fsrs_json);
    expect(after.due_at).toBe(before.due_at);
    expect(after.suspended).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM review_log WHERE user_id = ?", uid)).toBe(0);
    expect((await queue()).map((c) => c.cardId)).toContain("ta-c01");
  });

  it("is idempotent: a second undo (or an unknown id) answers ok and changes nothing", async () => {
    await learn("ta");
    const uid = await userId(A);
    await review("ta-c01", 3, "undo-twice-1");
    expect((await undo("undo-twice-1")).status).toBe(200);
    const once = await stateOf(uid, "ta-c01");
    expect((await undo("undo-twice-1")).status).toBe(200);
    expect((await undo("never-rated-1")).status).toBe(200);
    expect(await stateOf(uid, "ta-c01")).toEqual(once);
  });

  it("concurrent identical undos → both ok, the review is undone once", async () => {
    await learn("ta");
    const uid = await userId(A);
    const before = await stateOf(uid, "ta-c06");
    await review("ta-c06", 3, "undo-race-01");
    const [r1, r2] = await Promise.all([undo("undo-race-01"), undo("undo-race-01")]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    sameCard((await stateOf(uid, "ta-c06")).fsrs_json, before.fsrs_json);
    expect(await count("SELECT COUNT(*) AS n FROM review_log WHERE user_id = ?", uid)).toBe(0);
  });

  it("only the card's latest review can be undone: an older one → 409 stale, nothing changes", async () => {
    await learn("ta");
    const uid = await userId(A);
    await review("ta-c01", 1, "undo-old-01");
    const mid = await stateOf(uid, "ta-c01");
    await review("ta-c01", 3, "undo-new-01");
    const latest = await stateOf(uid, "ta-c01");

    const res = await undo("undo-old-01");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "stale" });
    expect(await stateOf(uid, "ta-c01")).toEqual(latest);
    expect(await count("SELECT COUNT(*) AS n FROM review_log WHERE user_id = ?", uid)).toBe(2);

    // Undoing the latest steps back one review; then the older one is the latest and can go too.
    expect((await undo("undo-new-01")).status).toBe(200);
    sameCard((await stateOf(uid, "ta-c01")).fsrs_json, mid.fsrs_json);
    expect((await undo("undo-old-01")).status).toBe(200);
    expect(await count("SELECT COUNT(*) AS n FROM review_log WHERE user_id = ?", uid)).toBe(0);
  });

  it("undoing the Again that made a leech unsuspends the card and gives the lapse back", async () => {
    await learn("ta");
    const uid = await userId(A);
    await makeMature(uid, "ta-c05", 5);
    await review("ta-c05", 1, "undo-leech-1");
    expect((await stateOf(uid, "ta-c05")).suspended).toBe(1);

    expect((await undo("undo-leech-1")).status).toBe(200);
    const st = await stateOf(uid, "ta-c05");
    expect(st.suspended).toBe(0);
    expect(reviveCard(st.fsrs_json).lapses).toBe(5);
    expect((await queue()).map((c) => c.cardId)).toContain("ta-c05");
  });

  it("restores the due_at column the card had (e.g. a weakness push), not the FSRS due", async () => {
    await learn("ta");
    const uid = await userId(A);
    const pushed = "2020-01-01T00:00:00.000Z";
    await env.DB.prepare("UPDATE card_state SET due_at = ? WHERE user_id = ? AND card_id = ?").bind(pushed, uid, "ta-c02").run();
    await review("ta-c02", 3, "undo-push-01");
    expect((await undo("undo-push-01")).status).toBe(200);
    expect((await stateOf(uid, "ta-c02")).due_at).toBe(pushed);
  });

  it("keeps a weakness push that happened after the review (the card stays due)", async () => {
    await learn("ta");
    const uid = await userId(A);
    const before = await stateOf(uid, "ta-c03");
    await review("ta-c03", 4, "undo-late-01");
    const pushedAt = "2020-06-01T00:00:00.000Z"; // earlier than the pre-review due
    await env.DB.prepare("UPDATE card_state SET due_at = ? WHERE user_id = ? AND card_id = ?").bind(pushedAt, uid, "ta-c03").run();
    expect((await undo("undo-late-01")).status).toBe(200);
    const st = await stateOf(uid, "ta-c03");
    sameCard(st.fsrs_json, before.fsrs_json);
    expect(st.due_at).toBe(pushedAt);
  });

  it("a review that predates prevDueAt falls back to the rolled-back FSRS due", async () => {
    await learn("ta");
    const uid = await userId(A);
    await review("ta-c04", 3, "undo-legacy1");
    const row = await env.DB.prepare("SELECT revlog_json FROM review_log WHERE client_review_id = ?").bind("undo-legacy1").first<{ revlog_json: string }>();
    const { prevDueAt: _drop, ...legacy } = JSON.parse(row!.revlog_json) as Record<string, unknown>;
    await env.DB.prepare("UPDATE review_log SET revlog_json = ? WHERE client_review_id = ?").bind(JSON.stringify(legacy), "undo-legacy1").run();

    expect((await undo("undo-legacy1")).status).toBe(200);
    const st = await stateOf(uid, "ta-c04");
    expect(st.due_at).toBe(reviveCard(st.fsrs_json).dueAt.toISOString());
  });

  it("another user's clientReviewId is not theirs to undo: ok, and the owner's review stays", async () => {
    await learn("ta");
    await learn("ta", B);
    const uid = await userId(A);
    await review("ta-c01", 3, "undo-owner-1");
    const st = await stateOf(uid, "ta-c01");
    expect((await undo("undo-owner-1", B)).status).toBe(200);
    expect(await stateOf(uid, "ta-c01")).toEqual(st);
    expect(await count("SELECT COUNT(*) AS n FROM review_log WHERE user_id = ?", uid)).toBe(1);
  });

  it("400 for a bad body", async () => {
    for (const body of [{}, { clientReviewId: "short" }, { clientReviewId: "undo-extra-1", x: 1 }]) {
      expect((await post("/api/review/undo", body)).status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe("POST /api/cards/:id/flag", () => {
  it("inserts a card_flags row with the trimmed reason", async () => {
    const res = await post("/api/cards/ta-c01/flag", { reason: "  back is wrong  " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const uid = await userId(A);
    const row = await env.DB.prepare("SELECT * FROM card_flags WHERE user_id = ?").bind(uid).first();
    expect(row).toMatchObject({ card_id: "ta-c01", reason: "back is wrong", resolved_at: null });
    expect(typeof row!.created_at).toBe("string");
  });

  it("404 for an unknown or retired card", async () => {
    expect((await post("/api/cards/nope/flag", { reason: "x" })).status).toBe(404);
    await seed(fixture("ta-c02"), 2);
    expect((await post("/api/cards/ta-c02/flag", { reason: "x" })).status).toBe(404);
    expect(await count("SELECT COUNT(*) AS n FROM card_flags")).toBe(0);
  });

  it.each([[{ reason: "" }], [{ reason: "   " }], [{ reason: "x".repeat(501) }], [{}], [{ reason: 1 }]])(
    "rejects %j with 400",
    async (body) => {
      const res = await post("/api/cards/ta-c01/flag", body);
      expect(res.status).toBe(400);
      expect(await count("SELECT COUNT(*) AS n FROM card_flags")).toBe(0);
    },
  );
});

// ---------------------------------------------------------------------------
// Isolation
// ---------------------------------------------------------------------------

describe("multi-user isolation", () => {
  it("user A's rating does not affect user B's queue or today counts", async () => {
    await learn("ta", A);
    await learn("ta", B);
    const todayB0 = (await (await call("/api/today", {}, B)).json()) as TodayPlan;
    const queueB0 = await queue(B);
    expect(queueB0.map((c) => c.cardId)).toContain("ta-c01");

    expect((await review("ta-c01", 3, "iso-000001", A)).status).toBe(200);
    expect((await review("ta-c02", 4, "iso-000002", A)).status).toBe(200);

    expect((await queue(B)).map((c) => c.cardId)).toEqual(queueB0.map((c) => c.cardId));
    const todayB1 = (await (await call("/api/today", {}, B)).json()) as TodayPlan;
    expect(todayB1.reviews).toEqual(todayB0.reviews);
    expect(await queue(A)).toHaveLength(13);
  });

  it("another user's clientReviewId → 409 conflict without touching state", async () => {
    await learn("ta", A);
    await learn("ta", B);
    expect((await review("ta-c01", 3, "shared-id-01", A)).status).toBe(200);
    const res = await review("ta-c01", 3, "shared-id-01", B);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "conflict" });
    const uidB = await userId(B);
    expect(reviveCard((await stateOf(uidB, "ta-c01")).fsrs_json).reps).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM review_log WHERE user_id = ?", uidB)).toBe(0);
  });
});
