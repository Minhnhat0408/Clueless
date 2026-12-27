// Turning busy mode off again (DELETE /api/today/busy): the plan, the streak and the reminder cron all
// read day_flags, so clearing the flag must restore the normal day everywhere.
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { ContentBundle, Question, Topic } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import { studyDay } from "../../src/core/day";
import type { TodayPlan } from "../../src/core/types";
import app from "../../src/worker/index";
import { clearBusy, getReminderPlan, getToday, setBusy } from "../../src/worker/services/today";
import { joinSeedCourses } from "./join";

const topicOf = (id: string, order: number): Topic => ({
  id,
  domain: "be",
  title: `Title ${id}`,
  order,
  sources: [],
  preQuestions: ["?"],
  lessonMd: "# L",
  links: [],
});
const mcq = (id: string, topic: string): Question => ({
  id,
  topic,
  kind: "mcq",
  prompt: "p",
  choices: ["a", "b"],
  answerIndex: 0,
  explanation: "e",
});

const BUNDLE: ContentBundle = {
  tracks: [{ id: "tech", name: "Tech", order: 0 }],
  domains: [{ id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 }],
  topics: [topicOf("ta", 1), topicOf("tb", 2)],
  cards: [],
  questions: [mcq("ta-m1", "ta"), mcq("ta-m2", "ta")],
};

/** Wed 2026-12-16 10:00 JST; study day 2026-12-16. */
const NOW = new Date("2026-12-16T01:00:00.000Z");
const TODAY = "2026-12-16";
const YESTERDAY = "2026-12-15";
const UID = 1;
const OTHER = 2;

const p = (sql: string, ...binds: unknown[]) => env.DB.prepare(sql).bind(...binds);
const call = (path: string, init: RequestInit = {}) =>
  app.request(path, init, { ...env, DEV_BYPASS_AUTH: "1", DEV_USER_EMAIL: "a@x" });
const flags = async (uid = UID) =>
  (await p("SELECT study_day AS day, busy FROM day_flags WHERE user_id = ? ORDER BY study_day", uid).all<{ day: string; busy: number }>()).results;
const completeTa = (day: string) =>
  p(
    "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, 'ta', ?, ?, ?)",
    UID,
    `${day}T00:00:00.000Z`,
    `${day}T00:30:00.000Z`,
    day,
  );
const review = (day: string) =>
  p(
    "INSERT INTO review_log (user_id, client_review_id, card_id, rating, reviewed_at, study_day) VALUES (?, 'r-1', 'ta-c01', 3, ?, ?)",
    UID,
    `${day}T03:00:00.000Z`,
    day,
  );

beforeEach(async () => {
  const tables = ["tracks", "domains", "topics", "cards", "questions", "users", "topic_progress", "card_state", "review_log",
    "question_state", "test_attempts", "settings", "day_flags", "user_domains"];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.batch(toSeedSql(BUNDLE, 1).map((s) => env.DB.prepare(s)));
  await env.DB.batch([
    p("INSERT INTO users (id, email, created_at) VALUES (?, 'a@x', '2026-12-01T00:00:00.000Z')", UID),
    p("INSERT INTO users (id, email, created_at) VALUES (?, 'b@x', '2026-12-01T00:00:00.000Z')", OTHER),
  ]);
  await joinSeedCourses(UID, OTHER);
});

describe("DELETE /api/today/busy", () => {
  it("turns busy off: the plan shows the lesson and the test again", async () => {
    await completeTa(studyDay(new Date(Date.now() - 2 * 86_400_000))).run();
    const busy = await call("/api/today/busy", { method: "POST", headers: { Origin: "http://localhost" } });
    expect(busy.status).toBe(200);
    const on = (await (await call("/api/today")).json()) as TodayPlan;
    expect(on).toMatchObject({ busy: true, pauseReason: "busy", test: { remaining: 0 } });
    expect(on.lessons[0]!.topic).toBeNull();

    const res = await call("/api/today/busy", { method: "DELETE", headers: { Origin: "http://localhost" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });

    const off = (await (await call("/api/today")).json()) as TodayPlan;
    expect(off).toMatchObject({ busy: false, pauseReason: null, pausedNewLessons: false });
    expect(off.test.remaining).toBeGreaterThan(0);
    expect(off.lessons[0]!.topic?.id).toBe("tb");
    expect((await flags()).map((f) => f.busy)).toEqual([0]);
  });

  it("is idempotent: no row is a no-op (and creates none), a second clear changes nothing", async () => {
    const first = await call("/api/today/busy", { method: "DELETE", headers: { Origin: "http://localhost" } });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true });
    expect(await flags()).toEqual([]);

    await call("/api/today/busy", { method: "POST", headers: { Origin: "http://localhost" } });
    for (let i = 0; i < 2; i++) {
      expect((await call("/api/today/busy", { method: "DELETE", headers: { Origin: "http://localhost" } })).status).toBe(200);
    }
    expect((await flags()).map((f) => f.busy)).toEqual([0]);
  });

  it("can be turned on again after being turned off", async () => {
    await setBusy(env.DB, UID, NOW);
    await clearBusy(env.DB, UID, NOW);
    await setBusy(env.DB, UID, NOW);
    expect((await getToday(env.DB, UID, NOW)).busy).toBe(true);
  });

  it("only clears today's flag for this user", async () => {
    await env.DB.batch([
      p("INSERT INTO day_flags (user_id, study_day, busy) VALUES (?, ?, 1)", UID, YESTERDAY),
      p("INSERT INTO day_flags (user_id, study_day, busy) VALUES (?, ?, 1)", UID, TODAY),
      p("INSERT INTO day_flags (user_id, study_day, busy) VALUES (?, ?, 1)", OTHER, TODAY),
    ]);
    await clearBusy(env.DB, UID, NOW);
    expect(await flags(UID)).toEqual([
      { day: YESTERDAY, busy: 1 },
      { day: TODAY, busy: 0 },
    ]);
    expect(await flags(OTHER)).toEqual([{ day: TODAY, busy: 1 }]);
  });

  it("rejects a cross-origin request and leaves busy on", async () => {
    await setBusy(env.DB, UID, new Date());
    const res = await call("/api/today/busy", { method: "DELETE", headers: { Origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect((await flags()).map((f) => f.busy)).toEqual([1]);
  });
});

describe("after clearing busy mode", () => {
  it("the streak counts today only with real activity", async () => {
    await env.DB.batch([review(YESTERDAY)]);
    await setBusy(env.DB, UID, NOW);
    expect((await getToday(env.DB, UID, NOW)).streak).toBe(2); // yesterday + busy today

    await clearBusy(env.DB, UID, NOW);
    expect((await getToday(env.DB, UID, NOW)).streak).toBe(1); // today is inactive: yesterday's streak, not broken yet

    await env.DB.batch([p("DELETE FROM review_log"), review(TODAY)]);
    expect((await getToday(env.DB, UID, NOW)).streak).toBe(1); // a real review today counts
  });

  it("a cleared busy day alone is not an active day", async () => {
    await setBusy(env.DB, UID, NOW);
    expect((await getToday(env.DB, UID, NOW)).streak).toBe(1);
    await clearBusy(env.DB, UID, NOW);
    expect((await getToday(env.DB, UID, NOW)).streak).toBe(0);
  });

  it("the reminder plan reads the cleared flag: not busy, test and lesson back", async () => {
    await env.DB.batch([completeTa(YESTERDAY)]);
    await setBusy(env.DB, UID, NOW);
    expect((await getReminderPlan(env.DB, UID, NOW)).plan).toMatchObject({ busy: true, test: { remaining: 0 } });

    await clearBusy(env.DB, UID, NOW);
    const { plan } = await getReminderPlan(env.DB, UID, NOW);
    expect(plan.busy).toBe(false);
    expect(plan.pauseReason).toBeNull();
    expect(plan.test.remaining).toBeGreaterThan(0);
    expect(plan.lessons[0]!.topic?.id).toBe("tb");
  });
});
