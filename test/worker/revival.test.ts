// Streak revival: a missed weekday is restored once its leftover cards are cleared, on the next weekday at the latest.
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { ContentBundle } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import { newState, serializeCard } from "../../src/core/fsrs";
import { addDays, studyDay } from "../../src/core/day";
import { lastWeekday } from "../../src/core/streak";
import app from "../../src/worker/index";
import { submitReview } from "../../src/worker/services/review";
import { getToday, loadStreak, setBusy } from "../../src/worker/services/today";
import { joinSeedCourses } from "./join";

const BUNDLE: ContentBundle = {
  tracks: [{ id: "tech", name: "Tech", order: 0 }],
  domains: [{ id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 }],
  topics: [{ id: "ta", domain: "be", title: "A", order: 1, sources: [], preQuestions: ["?"], lessonMd: "# L", links: [] }],
  cards: ["c1", "c2", "c3"].map((id) => ({ id, topic: "ta", kind: "qa" as const, front: "f", back: "b" })),
  questions: [],
};
const UID = 1;
/** Fri 2026-12-18 10:00 JST. Mon-Wed studied, Thu 17 missed. */
const FRI = new Date("2026-12-18T01:00:00.000Z");
const MISSED = "2026-12-17";
const p = (sql: string, ...b: unknown[]) => env.DB.prepare(sql).bind(...b);
const log = (day: string, uid = UID) =>
  p("INSERT INTO review_log (user_id, client_review_id, card_id, rating, reviewed_at, study_day) VALUES (?, ?, 'x', 3, ?, ?)",
    uid, `seed-${uid}-${day}`, `${day}T03:00:00.000Z`, day);
const card = async (id: string, dueAt: string) =>
  p("INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day) VALUES (?, ?, ?, ?, '2026-12-14')",
    UID, id, serializeCard(await newState(id, new Date("2026-12-14T01:00:00.000Z"))), dueAt);
const rate = (cardId: string, now = FRI) =>
  submitReview(env.DB, UID, { clientReviewId: `rate-${cardId}-${now.getTime()}`, cardId, rating: 3, durationMs: 1 }, now);
const repaired = async () =>
  (await p("SELECT user_id AS u, study_day AS d FROM day_flags WHERE repaired = 1").all<{ u: number; d: string }>()).results;

beforeEach(async () => {
  const tables = ["tracks", "domains", "topics", "cards", "questions", "users", "topic_progress", "card_state", "review_log",
    "question_state", "test_attempts", "settings", "day_flags", "user_domains"];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.batch(toSeedSql(BUNDLE, 1).map((s) => env.DB.prepare(s)));
  await p("INSERT INTO users (id, email, created_at) VALUES (1, 'a@x', '2026-12-01T00:00:00.000Z')").run();
  await joinSeedCourses(1);
  await env.DB.batch(["2026-12-14", "2026-12-15", "2026-12-16"].map((d) => log(d)));
});

describe("streak revival", () => {
  it("offers it with only the cards left from the missed day", async () => {
    await env.DB.batch([
      await card("c1", "2026-12-16T19:00:00.000Z"), // due Thu
      await card("c2", "2026-12-17T18:59:00.000Z"), // still Thu
      await card("c3", "2026-12-17T19:00:00.000Z"), // due Fri: not part of it
    ]);
    const plan = await getToday(env.DB, UID, FRI);
    expect(plan.streak).toBe(0);
    expect(plan.revival).toEqual({ missedDay: MISSED, streak: 3, lastDay: "2026-12-18", cardsLeft: 2 });
    expect(plan.revivedDay).toBeNull();
    expect(await repaired()).toEqual([]);
  });

  it("the last leftover card revives it, without opening Today", async () => {
    await env.DB.batch([await card("c1", "2026-12-16T19:00:00.000Z"), await card("c2", "2026-12-16T19:00:00.000Z")]);
    await rate("c1");
    expect(await repaired()).toEqual([]);
    expect(await loadStreak(env.DB, UID, "2026-12-18")).toBe(1);
    await rate("c2");
    expect(await repaired()).toEqual([{ u: UID, d: MISSED }]);
    const plan = await getToday(env.DB, UID, FRI);
    expect(plan).toMatchObject({ streak: 5, revival: null, revivedDay: MISSED });
  });

  it("no cards left: any study revives it, busy mode alone does not", async () => {
    await setBusy(env.DB, UID, FRI);
    expect((await getToday(env.DB, UID, FRI)).revival).toMatchObject({ cardsLeft: 0 });
    await log("2026-12-18").run();
    expect(await getToday(env.DB, UID, FRI)).toMatchObject({ streak: 5, revival: null, revivedDay: MISSED });
  });

  it("the daily cap reached counts as done", async () => {
    await env.DB.batch([await card("c1", "2026-12-16T19:00:00.000Z"), await card("c2", "2026-12-16T19:00:00.000Z"),
      p("INSERT INTO settings (user_id, key, value_json) VALUES (1, 'maxReviewsPerDay', '1')")]);
    await rate("c1");
    expect(await repaired()).toEqual([{ u: UID, d: MISSED }]);
  });

  it("too late: nothing is offered or restored", async () => {
    await (await card("c1", "2026-12-16T19:00:00.000Z")).run();
    const mon = new Date("2026-12-21T01:00:00.000Z");
    await rate("c1", mon);
    expect((await getToday(env.DB, UID, mon)).revival).toBeNull();
    expect(await repaired()).toEqual([]);
  });

  it("keeps a busy flag already on that day off and another user untouched", async () => {
    await p("INSERT INTO day_flags (user_id, study_day, busy) VALUES (1, ?, 0)", MISSED).run();
    await log("2026-12-18").run();
    await getToday(env.DB, UID, FRI);
    expect((await p("SELECT user_id, busy, repaired FROM day_flags").all()).results).toEqual([{ user_id: 1, busy: 0, repaired: 1 }]);
  });
});

describe("POST /api/topics/:id/complete", () => {
  it("revives by itself, without loading Today", async () => {
    // The route uses the real clock: build the gap around it.
    const today = studyDay(new Date());
    const missed = lastWeekday(today);
    await p("DELETE FROM review_log").run();
    await env.DB.batch([1, 2, 3, 4, 5].map((n) => log(addDays(missed, -n))));
    await p("INSERT INTO topic_progress (user_id, topic_id, started_at) VALUES (1, 'ta', '2026-12-01T00:00:00.000Z')").run();
    const res = await app.request(
      "/api/topics/ta/complete",
      { method: "POST", headers: { Origin: "http://localhost" } },
      { ...env, DEV_BYPASS_AUTH: "1", DEV_USER_EMAIL: "a@x" },
    );
    expect(res.status).toBe(200);
    expect(await repaired()).toEqual([{ u: UID, d: missed }]);
  });
});
