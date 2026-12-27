// Task 2: a user_domains row with enabled = 0 hides that domain from every learning query (review queue, due count,
// daily test, new cards, Today lessons); lessons_per_day overrides the domain's default (0 = no new lesson).
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { Card, ContentBundle, Question, Topic } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import { newState, serializeCard } from "../../src/core/fsrs";
import { getReviewQueue } from "../../src/worker/services/review";
import { getTestToday } from "../../src/worker/services/tests";
import { countDue, getToday } from "../../src/worker/services/today";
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
    { id: "aws", name: "AWS", order: 1 },
  ],
  domains: [
    { id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 },
    { id: "aws", track: "aws", name: "AWS SAA", order: 1, lessonsPerDay: 2 },
  ],
  topics: [
    topicOf("b1", "be", 1),
    topicOf("b2", "be", 2),
    topicOf("a1", "aws", 1),
    topicOf("a2", "aws", 2),
    topicOf("a3", "aws", 3),
  ],
  cards: [...cardsFor("b1", 2), ...cardsFor("b2", 2), ...cardsFor("a1", 2), ...cardsFor("a2", 2), ...cardsFor("a3", 2)],
  questions: [mcq("b1-m1", "b1"), mcq("a1-m1", "a1")],
};

/** Wed 2026-12-16 10:00 JST; study day 2026-12-16. */
const NOW = new Date("2026-12-16T01:00:00.000Z");
const UID = 1;
const OTHER = 2;
const PAST = "2000-01-01T00:00:00.000Z";

const p = (sql: string, ...binds: unknown[]) => env.DB.prepare(sql).bind(...binds);
const complete = (topic: string, day: string, uid = UID) =>
  p(
    "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, ?, ?, ?, ?)",
    uid,
    topic,
    `${day}T00:00:00.000Z`,
    `${day}T00:30:00.000Z`,
    day,
  );
const pref = (domainId: string, enabled: number, lessonsPerDay: number | null = null, uid = UID) =>
  p("INSERT INTO user_domains (user_id, domain_id, enabled, lessons_per_day) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, domain_id) DO UPDATE SET enabled = excluded.enabled, lessons_per_day = excluded.lessons_per_day", uid, domainId, enabled, lessonsPerDay);

/** Card states due long ago for b1's and a1's cards (both topics completed long ago). */
async function dueCards() {
  const ids = ["b1-c01", "b1-c02", "a1-c01", "a1-c02"];
  await env.DB.batch(
    await Promise.all(
      ids.map(async (id) =>
        p(
          "INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day) VALUES (?, ?, ?, ?, '2000-01-01')",
          UID,
          id,
          serializeCard(await newState(id, new Date(PAST))),
          PAST,
        ),
      ),
    ),
  );
}

const queueIds = async () => (await getReviewQueue(env.DB, UID, NOW, 50)).map((c) => c.cardId).sort();
const testIds = async () => (await getTestToday(env.DB, UID, NOW)).map((q) => q.questionId).sort();

beforeEach(async () => {
  const tables = ["tracks", "domains", "topics", "cards", "questions", "users", "topic_progress", "card_state", "review_log",
    "question_state", "test_attempts", "settings", "day_flags", "user_domains"];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.batch(toSeedSql(BUNDLE, 1).map((s) => env.DB.prepare(s)));
  await env.DB.batch([
    p("INSERT INTO users (id, email, created_at) VALUES (?, 'a@x', '2026-12-01T00:00:00.000Z')", UID),
    p("INSERT INTO users (id, email, created_at) VALUES (?, 'b@x', '2026-12-01T00:00:00.000Z')", OTHER),
    complete("b1", "2000-01-01"),
    complete("a1", "2000-01-02"),
  ]);
  await joinSeedCourses(UID, OTHER);
  await dueCards();
});

describe("domain prefs", () => {
  it("baseline: with both domains joined and on, both count everywhere", async () => {
    expect(await queueIds()).toEqual(["a1-c01", "a1-c02", "b1-c01", "b1-c02"]);
    expect(await countDue(env.DB, UID, NOW)).toBe(4);
    expect(await testIds()).toEqual(["a1-m1", "b1-m1"]);
    const plan = await getToday(env.DB, UID, NOW);
    expect(plan.lessons.map((l) => [l.domainId, l.topic?.id ?? null])).toEqual([
      ["be", "b2"],
      ["aws", "a2"],
    ]);
  });

  it("aws disabled: review queue, due count, test and Today lessons skip aws", async () => {
    await pref("aws", 0).run();
    expect(await queueIds()).toEqual(["b1-c01", "b1-c02"]);
    expect(await countDue(env.DB, UID, NOW)).toBe(2);
    expect(await testIds()).toEqual(["b1-m1"]);
    const plan = await getToday(env.DB, UID, NOW);
    expect(plan.lessons).toEqual([
      {
        domainId: "be",
        domainName: "Backend",
        trackId: "tech",
        trackName: "Tech",
        topic: { id: "b2", title: "Title b2", domainName: "Backend" },
        doneForToday: false,
      },
    ]);
    expect(plan.lowRunway.map((r) => r.domainId)).not.toContain("aws");
    expect(plan.reviews.due).toBe(2);
    expect(plan.test.remaining).toBe(1);
  });

  it("a completed lesson in a disabled domain introduces no new cards and does not count as pending", async () => {
    await env.DB.batch([pref("aws", 0), complete("a2", "2026-12-15")]);
    await getToday(env.DB, UID, NOW);
    const n = await p("SELECT count(*) AS n FROM card_state WHERE user_id = ? AND card_id LIKE 'a2-%'", UID).first<{ n: number }>();
    expect(n!.n).toBe(0);

    await pref("aws", 1).run();
    await getToday(env.DB, UID, NOW);
    const m = await p("SELECT count(*) AS n FROM card_state WHERE user_id = ? AND card_id LIKE 'a2-%'", UID).first<{ n: number }>();
    expect(m!.n).toBe(2);
  });

  it("a started-not-completed aws lesson is hidden while aws is disabled and is next again after re-enabling", async () => {
    await p("INSERT INTO topic_progress (user_id, topic_id, started_at) VALUES (?, 'a3', '2026-12-15T00:00:00.000Z')", UID).run();
    await pref("aws", 0).run();
    let plan = await getToday(env.DB, UID, NOW);
    expect(plan.lessons.map((l) => l.domainId)).toEqual(["be"]);

    await pref("aws", 1).run();
    plan = await getToday(env.DB, UID, NOW);
    expect(plan.lessons.find((l) => l.domainId === "aws")).toMatchObject({ topic: { id: "a3" }, doneForToday: false });
  });

  it("be lessonsPerDay 0: be absent from lessons and lowRunway, be due cards still reviewed", async () => {
    await pref("be", 1, 0).run();
    const plan = await getToday(env.DB, UID, NOW);
    expect(plan.lessons.map((l) => l.domainId)).toEqual(["aws"]);
    expect(plan.lowRunway.map((r) => r.domainId)).not.toContain("be");
    expect(plan.reviews.due).toBe(4);
    expect(plan.lessons.find((l) => l.domainId === "aws")).toMatchObject({ topic: { id: "a2" } });
    expect(await queueIds()).toEqual(["a1-c01", "a1-c02", "b1-c01", "b1-c02"]);
  });

  it("a user_domains lessonsPerDay overrides the content default", async () => {
    await env.DB.batch([pref("be", 1, 2), complete("b2", "2026-12-16")]);
    const plan = await getToday(env.DB, UID, NOW);
    // be: 1 done today, override 2 → still open (default 1 would be done)
    expect(plan.lessons.find((l) => l.domainId === "be")).toMatchObject({ doneForToday: false, topic: null });
  });

  it("all domains disabled: no lessons, no due reviews, no test", async () => {
    await env.DB.batch([pref("be", 0), pref("aws", 0)]);
    const plan = await getToday(env.DB, UID, NOW);
    expect(plan.lessons).toEqual([]);
    expect(plan.lowRunway).toEqual([]);
    expect(plan.reviews.due).toBe(0);
    expect(plan.test.remaining).toBe(0);
    expect(await queueIds()).toEqual([]);
  });

  it("another user's user_domains row does not affect this user", async () => {
    await env.DB.batch([pref("aws", 0, null, OTHER), pref("be", 1, 0, OTHER)]);
    expect(await queueIds()).toEqual(["a1-c01", "a1-c02", "b1-c01", "b1-c02"]);
    expect(await countDue(env.DB, UID, NOW)).toBe(4);
    expect(await testIds()).toEqual(["a1-m1", "b1-m1"]);
    const plan = await getToday(env.DB, UID, NOW);
    expect(plan.lessons.map((l) => [l.domainId, l.topic?.id ?? null])).toEqual([
      ["be", "b2"],
      ["aws", "a2"],
    ]);
  });
});
