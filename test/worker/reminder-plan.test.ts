// F3a: the cron's reminder plan is READ-ONLY (never introduces cards) and costs one D1 round trip,
// yet projects the same plan GET /api/today would produce after its new-card top-up.
import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Card, ContentBundle, Question, Topic } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import type { TodayPlan } from "../../src/core/types";
import { type PushSender, runReminders } from "../../src/worker/services/push";
import { getReminderPlan, getToday } from "../../src/worker/services/today";
import { joinSeedCourses } from "./join";

const topicOf = (id: string, domain: string, order: number): Topic => ({
  id,
  domain,
  title: `Title ${id}`,
  order,
  sources: [],
  preQuestions: ["?"],
  lessonMd: "# L",
  links: [],
});
const cardsFor = (topic: string, n: number): Card[] =>
  Array.from({ length: n }, (_, i) => ({ id: `${topic}-c${String(i + 1).padStart(2, "0")}`, topic, kind: "qa", front: "f", back: "b" }));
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
  tracks: [
    { id: "tech", name: "Tech", order: 0 },
    { id: "jp", name: "JP", order: 1 },
  ],
  domains: [
    { id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 },
    { id: "biz", track: "jp", name: "Biz", order: 1, lessonsPerDay: 2 },
  ],
  topics: [topicOf("ta", "be", 1), topicOf("tb", "be", 2), topicOf("tc", "be", 3), topicOf("ja", "biz", 1)],
  cards: [...cardsFor("ta", 20), ...cardsFor("tb", 3), ...cardsFor("ja", 4)],
  questions: [mcq("ta-m1", "ta"), mcq("ta-m2", "ta"), mcq("ja-m1", "ja")],
};

/** Wed 2026-12-16 10:00 JST; study day 2026-12-16. */
const NOW = new Date("2026-12-16T01:00:00.000Z");
const UID = 1;

const p = (sql: string, ...binds: unknown[]) => env.DB.prepare(sql).bind(...binds);
const complete = (topic: string, day: string) =>
  p(
    "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, ?, ?, ?, ?)",
    UID,
    topic,
    `${day}T00:00:00.000Z`,
    `${day}T00:30:00.000Z`,
    day,
  );
const setting = (key: string, value: number) =>
  p("INSERT OR REPLACE INTO settings (user_id, key, value_json) VALUES (?, ?, ?)", UID, key, JSON.stringify(value));
const cardStates = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM card_state").first<{ n: number }>())!.n;

const withoutStreak = ({ streak: _s, ...rest }: TodayPlan) => rest;

/** Reminder plan first (must not write), then the real Today (which tops up): the two must agree. */
async function expectParity(now = NOW) {
  const before = await cardStates();
  const reminder = await getReminderPlan(env.DB, UID, now);
  expect(await cardStates(), "getReminderPlan wrote card_state").toBe(before);
  const today = await getToday(env.DB, UID, now);
  expect(withoutStreak(reminder.plan)).toEqual(withoutStreak(today));
  return { reminder, today };
}

beforeEach(async () => {
  const tables = ["tracks", "domains", "topics", "cards", "questions", "users", "topic_progress", "card_state", "review_log",
    "question_state", "test_attempts", "settings", "day_flags", "push_subscriptions", "notification_log", "user_domains"];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.batch(toSeedSql(BUNDLE, 1).map((s) => env.DB.prepare(s)));
  await p("INSERT INTO users (id, email, created_at) VALUES (?, 'a@x', '2026-12-01T00:00:00.000Z')", UID).run();
  await joinSeedCourses(UID);
});

afterEach(() => vi.restoreAllMocks());

describe("getReminderPlan", () => {
  it("projects today's new-card top-up without writing (20 pending, cap 15)", async () => {
    await env.DB.batch([complete("ta", "2026-12-14"), complete("ja", "2026-12-15")]);
    const { reminder } = await expectParity();
    expect(reminder.plan.reviews.due).toBe(15);
    expect(reminder.plan.test.remaining).toBe(3);
    expect(reminder.reviewsDoneToday).toBe(0);
  });

  it("counts cards already introduced today against the cap", async () => {
    await env.DB.batch([complete("ta", "2026-12-14"), setting("newCardsPerDay", 4)]);
    await getToday(env.DB, UID, NOW); // introduces 4
    await setting("newCardsPerDay", 10).run();
    const { reminder } = await expectParity();
    expect(reminder.plan.reviews.due).toBe(10);
  });

  it("busy day: no projected cards, no test, no lessons", async () => {
    await env.DB.batch([complete("ta", "2026-12-14"), p("INSERT INTO day_flags (user_id, study_day, busy) VALUES (?, '2026-12-16', 1)", UID)]);
    const { reminder } = await expectParity();
    expect(reminder.plan).toMatchObject({ busy: true, reviews: { due: 0 }, test: { remaining: 0 } });
  });

  it("backlog / pending pauses, reviews done today, lessons done today and due cards agree with Today", async () => {
    await env.DB.batch([
      complete("ta", "2026-12-14"),
      complete("tb", "2026-12-16"),
      setting("backlogPause", 5),
      ...Array.from({ length: 3 }, (_, i) =>
        p(
          "INSERT INTO review_log (user_id, client_review_id, card_id, rating, reviewed_at, study_day) VALUES (?, ?, 'ta-c01', 3, ?, '2026-12-16')",
          UID,
          `r-${i}`,
          NOW.toISOString(),
        ),
      ),
    ]);
    const { reminder } = await expectParity();
    expect(reminder.reviewsDoneToday).toBe(3);
    expect(reminder.plan.pauseReason).toBe("backlog");
    // Second call: everything already introduced, still identical.
    await expectParity();
  });

  it("disabled domain excluded (lessons, projected new cards, test), still one D1 round trip", async () => {
    await env.DB.batch([
      complete("ta", "2026-12-14"),
      complete("ja", "2026-12-15"),
      setting("newCardsPerDay", 30),
      p("INSERT INTO user_domains (user_id, domain_id, enabled, lessons_per_day) VALUES (?, 'biz', 0, NULL) ON CONFLICT (user_id, domain_id) DO UPDATE SET enabled = 0", UID),
    ]);
    const calls = countD1Calls();
    await getReminderPlan(env.DB, UID, NOW);
    expect(calls()).toBe(1);
    vi.restoreAllMocks();
    while (restores.length) restores.pop()!();

    const { reminder } = await expectParity();
    expect(reminder.plan.lessons.map((l) => l.domainId)).toEqual(["be"]);
    expect(reminder.plan.reviews.due).toBe(20); // ta's 20 cards only, ja's 4 stay hidden
    expect(reminder.plan.test.remaining).toBe(2); // ta-m1, ta-m2; not ja-m1
  });

  it("is one D1 round trip", async () => {
    await env.DB.batch([complete("ta", "2026-12-14"), complete("ja", "2026-12-15")]);
    const calls = countD1Calls();
    await getReminderPlan(env.DB, UID, NOW);
    expect(calls()).toBe(1);
  });
});

const restores: (() => void)[] = [];
afterEach(() => {
  while (restores.length) restores.pop()!();
});

/** Counts D1 round trips: batch() calls plus statements executed on their own. */
function countD1Calls(): () => number {
  let n = 0;
  const proto = Object.getPrototypeOf(env.DB.prepare("SELECT 1")) as Record<string, (...a: unknown[]) => unknown>;
  for (const m of ["all", "run", "first", "raw"]) {
    const orig = proto[m]!;
    proto[m] = function (this: unknown, ...a: unknown[]) {
      n++;
      return orig.apply(this, a);
    };
    restores.push(() => {
      proto[m] = orig;
    });
  }
  const batch = env.DB.batch.bind(env.DB);
  vi.spyOn(env.DB, "batch").mockImplementation((stmts) => {
    n++;
    return batch(stmts);
  });
  return () => n;
}

describe("runReminders (read-only)", () => {
  const VAPID = { VAPID_PUBLIC_KEY: "k", VAPID_PRIVATE_KEY: "k", VAPID_SUBJECT: "mailto:t@example.com" };
  const ok: PushSender = async () => ({ status: 201 });

  it("never creates card_state rows, and says how many cards the top-up will bring", async () => {
    await env.DB.batch([
      complete("ta", "2026-12-14"),
      p(
        "INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (?, 'https://fcm.googleapis.com/fcm/send/1', 'p', 'a', ?)",
        UID,
        NOW.toISOString(),
      ),
    ]);
    const bodies: string[] = [];
    await runReminders({ ...env, ...VAPID }, "morning", new Date("2026-12-16T00:00:00Z"), async (e, s, payload) => {
      bodies.push(payload.body);
      return ok(e, s, payload);
    });
    expect(await cardStates()).toBe(0);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain("15 cards");
    // The user can still press "bận" before opening the app: nothing was introduced for today.
  });

  it("stays within 6 D1 calls per user (plus the user list)", async () => {
    await env.DB.batch([
      complete("ta", "2026-12-14"),
      p(
        "INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (?, 'https://fcm.googleapis.com/fcm/send/1', 'p', 'a', ?)",
        UID,
        NOW.toISOString(),
      ),
    ]);
    const calls = countD1Calls();
    await runReminders({ ...env, ...VAPID }, "evening", new Date("2026-12-16T12:00:00Z"), ok);
    expect(calls()).toBeLessThanOrEqual(1 + 6);
    expect(calls()).toBe(5); // users list, plan batch, claim, subscriptions, outcome
  });
});
