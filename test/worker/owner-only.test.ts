// Owner-only domains (domains.owner_only = 1) are visible only to users with is_owner = 1. Every API service that
// serves a domain, topic, card or question must hide them from anyone else, even when that user has rows that
// point at them (rows forged here to prove the filter is in the query, not only in what the app lets them do).
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { Card, ContentBundle, Question, Topic } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import { newState, serializeCard } from "../../src/core/fsrs";
import { getTopic, startTopic } from "../../src/worker/services/lessons";
import { getLibrary, getLibraryTopic, searchLibrary } from "../../src/worker/services/library";
import { getMastery, getProgress } from "../../src/worker/services/progress";
import { flagCard, getReviewQueue, submitReview } from "../../src/worker/services/review";
import { getDomainSettings, updateDomainSettings } from "../../src/worker/services/settings";
import { getTestToday, submitAnswer } from "../../src/worker/services/tests";
import { countDue, getToday } from "../../src/worker/services/today";
import { joinSeedCourses } from "./join";

const topicOf = (id: string, domain: string, links: string[] = []): Topic => ({
  id,
  domain,
  title: `Title ${id}`,
  order: 1,
  sources: [],
  preQuestions: ["?"],
  lessonMd: `# Secret ${id} body`,
  links,
});
const card = (topic: string): Card => ({ id: `${topic}-c01`, topic, kind: "qa", front: "f", back: "b" });
const mcq = (topic: string): Question => ({
  id: `${topic}-m1`,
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
    { id: "jp", name: "Japanese", order: 1 },
  ],
  domains: [
    { id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 },
    { id: "jp-biz", track: "jp", name: "JP Business", order: 1, lessonsPerDay: 1, ownerOnly: true },
  ],
  // j1 links to b1, so b1's backlinks would list j1 if the filter were missing.
  topics: [topicOf("b1", "be"), topicOf("b2", "be"), topicOf("j1", "jp-biz", ["b1"]), topicOf("j2", "jp-biz")],
  cards: [card("b1"), card("j1")],
  questions: [mcq("b1"), mcq("j1")],
};

const NOW = new Date("2026-12-16T01:00:00.000Z");
const OWNER = 1;
const GUEST = 2;
const PAST = "2000-01-01T00:00:00.000Z";
const p = (sql: string, ...binds: unknown[]) => env.DB.prepare(sql).bind(...binds);

/** As if `uid` had completed these topics long ago and had due card states for their cards (forged for GUEST). */
async function studied(uid: number, topicIds: string[]) {
  await env.DB.batch(
    await Promise.all(
      topicIds.flatMap((t) => [
        Promise.resolve(
          p(
            "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, ?, ?, ?, '2000-01-01')",
            uid,
            t,
            PAST,
            PAST,
          ),
        ),
        newState(`${t}-c01`, new Date(PAST)).then((s) =>
          p(
            "INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day) VALUES (?, ?, ?, ?, '2000-01-01')",
            uid,
            `${t}-c01`,
            serializeCard(s),
            PAST,
          ),
        ),
      ]),
    ),
  );
}

beforeEach(async () => {
  const tables = ["tracks", "domains", "topics", "cards", "questions", "users", "topic_progress", "card_state", "review_log",
    "question_state", "test_attempts", "settings", "day_flags", "user_domains", "card_flags"];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.batch(toSeedSql(BUNDLE, 1).map((s) => env.DB.prepare(s)));
  await env.DB.batch([
    p("INSERT INTO users (id, email, created_at, is_owner) VALUES (?, 'owner@x', '2026-12-01T00:00:00.000Z', 1)", OWNER),
    p("INSERT INTO users (id, email, created_at) VALUES (?, 'guest@x', '2026-12-02T00:00:00.000Z')", GUEST),
  ]);
  await joinSeedCourses(OWNER, GUEST);
  // A membership of an owner-only domain (joined before it became one) gives nothing: owner-only wins.
  await p("INSERT INTO user_domains (user_id, domain_id, joined) VALUES (?, 'jp-biz', 1)", GUEST).run();
  await studied(OWNER, ["b1", "j1"]);
  await studied(GUEST, ["b1", "j1"]);
});

const notFound = expect.objectContaining({ status: 404 });

describe("owner-only domains", () => {
  it("seed writes owner_only", async () => {
    const rows = await env.DB.prepare("SELECT id, owner_only FROM domains ORDER BY id").all();
    expect(rows.results).toEqual([
      { id: "be", owner_only: 0 },
      { id: "jp-biz", owner_only: 1 },
    ]);
  });

  it("the owner sees them everywhere", async () => {
    const lib = await getLibrary(env.DB, OWNER);
    expect(lib.tracks.map((t) => t.id)).toEqual(["tech", "jp"]);
    expect((await getLibraryTopic(env.DB, OWNER, "j1")).lessonMd).toContain("Secret j1");
    expect((await getLibraryTopic(env.DB, OWNER, "b1")).backlinks.map((b) => b.id)).toEqual(["j1"]);
    expect((await searchLibrary(env.DB, OWNER, "secret")).hits.map((h) => h.id)).toContain("j1");
    expect((await getDomainSettings(env.DB, OWNER)).domains.map((d) => d.id)).toEqual(["be", "jp-biz"]);
    expect((await getToday(env.DB, OWNER, NOW)).lessons.map((l) => l.domainId)).toEqual(["be", "jp-biz"]);
    expect((await getReviewQueue(env.DB, OWNER, NOW, 50)).map((c) => c.cardId).sort()).toEqual(["b1-c01", "j1-c01"]);
    expect((await getTestToday(env.DB, OWNER, NOW)).map((q) => q.questionId).sort()).toEqual(["b1-m1", "j1-m1"]);
  });

  it("another user sees no trace of them in lists, search, settings, Today or progress", async () => {
    const lib = await getLibrary(env.DB, GUEST);
    expect(lib.tracks.map((t) => t.id)).toEqual(["tech"]);
    expect(JSON.stringify(lib)).not.toMatch(/jp|j1|j2/);
    expect((await searchLibrary(env.DB, GUEST, "secret")).hits.map((h) => h.id)).toEqual(["b1", "b2"]);
    expect((await getLibraryTopic(env.DB, GUEST, "b1")).backlinks).toEqual([]);
    expect((await getDomainSettings(env.DB, GUEST)).domains.map((d) => d.id)).toEqual(["be"]);
    const today = await getToday(env.DB, GUEST, NOW);
    expect(today.lessons.map((l) => l.domainId)).toEqual(["be"]);
    expect(JSON.stringify(today)).not.toMatch(/jp-biz|j1|j2/);
    const progress = await getProgress(env.DB, GUEST, NOW);
    expect(progress.domains.map((d) => d.id)).toEqual(["be"]);
    expect((await getMastery(env.DB, GUEST)).topics.map((t) => t.topicId)).toEqual(["b1", "b2"]);
  });

  it("another user gets no owner-only cards or questions even with forged progress rows", async () => {
    expect((await getReviewQueue(env.DB, GUEST, NOW, 50)).map((c) => c.cardId)).toEqual(["b1-c01"]);
    expect(await countDue(env.DB, GUEST, NOW)).toBe(1);
    expect((await getTestToday(env.DB, GUEST, NOW)).map((q) => q.questionId)).toEqual(["b1-m1"]);
  });

  it("another user gets 404 for an owner-only topic, card or question by id", async () => {
    await expect(getLibraryTopic(env.DB, GUEST, "j1")).rejects.toEqual(notFound);
    await expect(getTopic(env.DB, GUEST, "j1")).rejects.toEqual(notFound);
    await expect(startTopic(env.DB, GUEST, "j2", ["a"], NOW)).rejects.toEqual(notFound);
    await expect(
      submitReview(env.DB, GUEST, { clientReviewId: "guest-review-1", cardId: "j1-c01", rating: 3, durationMs: 1000 }, NOW),
    ).rejects.toEqual(notFound);
    await expect(flagCard(env.DB, GUEST, "j1-c01", "x", NOW)).rejects.toEqual(notFound);
    await expect(
      submitAnswer(env.DB, GUEST, { clientAttemptId: "guest-attempt-1", questionId: "j1-m1", choiceIndex: 0 }, NOW),
    ).rejects.toEqual(notFound);
  });

  it("another user cannot turn an owner-only domain on in settings (unknown domain)", async () => {
    await expect(
      updateDomainSettings(env.DB, GUEST, [{ id: "jp-biz", enabled: true, lessonsPerDay: 1 }]),
    ).rejects.toEqual(expect.objectContaining({ status: 400 }));
  });
});
