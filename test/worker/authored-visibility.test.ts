// A course a user wrote (domains.author_id) is visible to that user only, not even to the app owner. Rows pointing at
// it are forged for the other users to prove the filter is in the query, not only in what the app lets them do.
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { ContentBundle } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import { newState, serializeCard } from "../../src/core/fsrs";
import { completeTopic, countPendingNewCards, getTopic, saveReanswers, startTopic } from "../../src/worker/services/lessons";
import { getLibrary, getLibraryTopic, searchLibrary } from "../../src/worker/services/library";
import { getMastery, getProgress } from "../../src/worker/services/progress";
import { flagCard, getReviewQueue, submitReview } from "../../src/worker/services/review";
import { getDomainSettings, updateDomainSettings } from "../../src/worker/services/settings";
import { getTestToday, gradeAttempt, submitAnswer } from "../../src/worker/services/tests";
import { countDue, getReminderPlan, getToday } from "../../src/worker/services/today";
import { joinSeedCourses } from "./join";

const BUNDLE: ContentBundle = {
  tracks: [
    { id: "tech", name: "Tech", order: 0 },
    { id: "mine", name: "My courses", order: 1 },
  ],
  domains: [{ id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 }],
  topics: [
    { id: "b1", domain: "be", title: "Title b1", order: 1, sources: [], preQuestions: ["?"], lessonMd: "# Secret b1 body", links: [] },
  ],
  cards: [{ id: "b1-c01", topic: "b1", kind: "qa", front: "f", back: "b" }],
  questions: [{ id: "b1-m1", topic: "b1", kind: "mcq", prompt: "p", choices: ["a", "b"], answerIndex: 0, explanation: "e" }],
};

const NOW = new Date("2026-12-16T01:00:00.000Z");
const PAST = "2000-01-01T00:00:00.000Z";
const OWNER = 1; // app owner, not the author
const AUTHOR = 2;
const GUEST = 3;
const OTHERS = [OWNER, GUEST];

const DOMAIN = "u2-d-x";
const TOPIC = "u2-l-x";
const CARD = `${TOPIC}-c01`;
const MCQ = `${TOPIC}-q01`;
const FREE = `${TOPIC}-q02`;
/** Nothing of the course may show up in a response to somebody else. */
const LEAK = /u2-|Private/;

const p = (sql: string, ...binds: unknown[]) => env.DB.prepare(sql).bind(...binds);

/** As if `uid` had completed these topics long ago and had due card states for their cards. */
async function studied(uid: number, topicIds: string[]) {
  await env.DB.batch(
    await Promise.all(
      topicIds.flatMap((t) => [
        Promise.resolve(
          p(
            "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day, pre_answers_json) VALUES (?, ?, ?, ?, '2000-01-01', '[\"a\"]')",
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

/** A published course of AUTHOR, as services/authoring.ts stores it. */
async function authoredRows() {
  await env.DB.batch([
    p(
      "INSERT INTO domains (id, track_id, name, order_index, author_id) VALUES (?, 'mine', 'Private course', 1, ?)",
      DOMAIN,
      AUTHOR,
    ),
    p(
      `INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json, links_json, author_id)
       VALUES (?, ?, 'Private title', 1, '# Secret Private body', '["?"]', '[]', '["b1"]', ?)`,
      TOPIC,
      DOMAIN,
      AUTHOR,
    ),
    p("INSERT INTO cards (id, topic_id, kind, front, back, author_id) VALUES (?, ?, 'qa', 'Private f', 'Private b', ?)", CARD, TOPIC, AUTHOR),
    p(
      `INSERT INTO questions (id, topic_id, kind, prompt, choices_json, answer_index, explanation, author_id)
       VALUES (?, ?, 'mcq', 'Private p', '["a","b"]', 0, 'Private e', ?)`,
      MCQ,
      TOPIC,
      AUTHOR,
    ),
    p(
      `INSERT INTO questions (id, topic_id, kind, prompt, model_answer, rubric_json, related_card_ids_json, author_id)
       VALUES (?, ?, 'free', 'Private free', 'Private answer', '["Private point"]', ?, ?)`,
      FREE,
      TOPIC,
      JSON.stringify([CARD]),
      AUTHOR,
    ),
  ]);
}

beforeEach(async () => {
  const tables = ["tracks", "domains", "topics", "cards", "questions", "users", "topic_progress", "card_state", "review_log",
    "question_state", "test_attempts", "settings", "day_flags", "user_domains", "card_flags"];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.batch(toSeedSql(BUNDLE, 1).map((s) => env.DB.prepare(s)));
  await env.DB.batch([
    p("INSERT INTO users (id, email, created_at, is_owner) VALUES (?, 'owner@x', ?, 1)", OWNER, PAST),
    p("INSERT INTO users (id, email, created_at) VALUES (?, 'author@x', ?)", AUTHOR, PAST),
    p("INSERT INTO users (id, email, created_at) VALUES (?, 'guest@x', ?)", GUEST, PAST),
  ]);
  await joinSeedCourses(OWNER, AUTHOR, GUEST);
});

const notFound = expect.objectContaining({ status: 404 });

/** The course exists and everybody has (forged) progress on it. */
async function forged() {
  await authoredRows();
  for (const uid of [OWNER, AUTHOR, GUEST]) {
    await studied(uid, ["b1", TOPIC]);
    await env.DB.batch([
      p("INSERT INTO question_state (user_id, question_id, fsrs_json, due_at) VALUES (?, ?, '{}', ?)", uid, MCQ, PAST),
      p("INSERT INTO user_domains (user_id, domain_id, enabled) VALUES (?, ?, 1)", uid, DOMAIN),
    ]);
  }
}

/** A forged earlier answer to the free question; `score` null = waiting for a grade. */
async function attempt(uid: number, score: number | null) {
  const row = await p(
    `INSERT INTO test_attempts (user_id, client_attempt_id, question_id, study_day, answered_at, user_answer, score)
     VALUES (?, ?, ?, '2000-01-01', ?, 'mine', ?) RETURNING id`,
    uid,
    `forged-${uid}-${score}`,
    FREE,
    PAST,
    score,
  ).first<{ id: number }>();
  return row!.id;
}

describe("authored courses", () => {
  beforeEach(forged);

  it("the author sees the course everywhere", async () => {
    const lib = await getLibrary(env.DB, AUTHOR);
    expect(lib.tracks.map((t) => t.id)).toEqual(["tech", "mine"]);
    expect(lib.tracks[1]!.domains[0]!.topics.map((t) => t.id)).toEqual([TOPIC]);
    const detail = await getLibraryTopic(env.DB, AUTHOR, TOPIC);
    expect(detail.cards.map((c) => c.id)).toEqual([CARD]);
    expect((await getLibraryTopic(env.DB, AUTHOR, "b1")).backlinks.map((b) => b.id)).toEqual([TOPIC]);
    expect((await searchLibrary(env.DB, AUTHOR, "secret")).hits.map((h) => h.id)).toContain(TOPIC);
    expect((await getTopic(env.DB, AUTHOR, TOPIC)).lessonMd).toContain("Secret Private");
    expect((await getDomainSettings(env.DB, AUTHOR)).domains.map((d) => d.id)).toEqual(["be", DOMAIN]);
    expect((await getProgress(env.DB, AUTHOR, NOW)).domains.map((d) => d.id)).toEqual(["be", DOMAIN]);
    expect((await getMastery(env.DB, AUTHOR)).topics.map((t) => t.topicId)).toEqual(["b1", TOPIC]);
    expect((await getReviewQueue(env.DB, AUTHOR, NOW, 50)).map((c) => c.cardId).sort()).toEqual(["b1-c01", CARD]);
    expect(await countDue(env.DB, AUTHOR, NOW)).toBe(2);
    expect((await getTestToday(env.DB, AUTHOR, NOW)).map((q) => q.questionId)).toContain(MCQ);
    const id = await attempt(AUTHOR, null);
    await expect(gradeAttempt(env.DB, AUTHOR, { attemptId: id, score: 0, grader: "self" }, NOW)).resolves.toEqual({ ok: true });
  });

  it.each(OTHERS)("user %i sees no trace of it in lists, search, settings, Today or progress", async (uid) => {
    const lib = await getLibrary(env.DB, uid);
    expect(lib.tracks.map((t) => t.id)).toEqual(["tech"]);
    expect(JSON.stringify(lib)).not.toMatch(LEAK);
    expect((await searchLibrary(env.DB, uid, "secret")).hits.map((h) => h.id)).toEqual(["b1"]);
    expect((await getLibraryTopic(env.DB, uid, "b1")).backlinks).toEqual([]);
    expect((await getTopic(env.DB, uid, "b1")).backlinks).toEqual([]);
    expect((await getDomainSettings(env.DB, uid)).domains.map((d) => d.id)).toEqual(["be"]);
    expect(JSON.stringify(await getToday(env.DB, uid, NOW))).not.toMatch(LEAK);
    expect((await getReminderPlan(env.DB, uid, NOW)).plan.lessons.map((l) => l.domainId)).not.toContain(DOMAIN);
    expect((await getProgress(env.DB, uid, NOW)).domains.map((d) => d.id)).toEqual(["be"]);
    expect((await getMastery(env.DB, uid)).topics.map((t) => t.topicId)).toEqual(["b1"]);
  });

  it.each(OTHERS)("user %i gets none of its cards or questions despite forged progress", async (uid) => {
    expect((await getReviewQueue(env.DB, uid, NOW, 50)).map((c) => c.cardId)).toEqual(["b1-c01"]);
    expect(await countDue(env.DB, uid, NOW)).toBe(1);
    expect((await getReminderPlan(env.DB, uid, NOW)).plan.reviews.due).toBe(1);
    expect((await getTestToday(env.DB, uid, NOW)).map((q) => q.questionId)).toEqual(["b1-m1"]);
  });

  it.each([...OTHERS, AUTHOR])("user %i: only the author's new cards include the course's", async (uid) => {
    await p("DELETE FROM card_state WHERE user_id = ? AND card_id = ?", uid, CARD).run();
    expect(await countPendingNewCards(env.DB, uid)).toBe(uid === AUTHOR ? 1 : 0);
    await getToday(env.DB, uid, NOW);
    const n = await p("SELECT count(*) AS n FROM card_state WHERE user_id = ? AND card_id = ?", uid, CARD).first("n");
    expect(n).toBe(uid === AUTHOR ? 1 : 0);
  });

  it.each(OTHERS)("user %i gets 404 for its topic, card or question by id", async (uid) => {
    await expect(getLibraryTopic(env.DB, uid, TOPIC)).rejects.toEqual(notFound);
    await expect(getTopic(env.DB, uid, TOPIC)).rejects.toEqual(notFound);
    await expect(startTopic(env.DB, uid, TOPIC, ["a"], NOW)).rejects.toEqual(notFound);
    await expect(saveReanswers(env.DB, uid, TOPIC, ["a"])).rejects.toEqual(notFound);
    await expect(completeTopic(env.DB, uid, TOPIC, NOW)).rejects.toEqual(notFound);
    await expect(
      submitReview(env.DB, uid, { clientReviewId: `review-${uid}`, cardId: CARD, rating: 3, durationMs: 1 }, NOW),
    ).rejects.toEqual(notFound);
    await expect(flagCard(env.DB, uid, CARD, "x", NOW)).rejects.toEqual(notFound);
    await expect(
      submitAnswer(env.DB, uid, { clientAttemptId: `attempt-${uid}`, questionId: MCQ, choiceIndex: 0 }, NOW),
    ).rejects.toEqual(notFound);
    await expect(
      updateDomainSettings(env.DB, uid, [{ id: DOMAIN, enabled: true, lessonsPerDay: 1 }]),
    ).rejects.toEqual(expect.objectContaining({ status: 400 }));
  });

  it.each(OTHERS)("user %i cannot read an answer by replaying a forged attempt", async (uid) => {
    await attempt(uid, null);
    await expect(
      submitAnswer(env.DB, uid, { clientAttemptId: `forged-${uid}-null`, questionId: FREE, userAnswer: "x" }, NOW),
    ).rejects.toEqual(notFound);
  });

  it.each(OTHERS)("user %i cannot grade a forged attempt, and nothing is written", async (uid) => {
    const id = await attempt(uid, null);
    await expect(gradeAttempt(env.DB, uid, { attemptId: id, score: 0, grader: "self" }, NOW)).rejects.toEqual(notFound);
    expect(await p("SELECT score FROM test_attempts WHERE id = ?", id).first("score")).toBeNull();
    expect(await p("SELECT count(*) AS n FROM question_state WHERE user_id = ? AND question_id = ?", uid, FREE).first("n")).toBe(0);
  });

  it("a removed (retired) course is hidden from its author too", async () => {
    await env.DB.prepare("UPDATE domains SET retired = 1 WHERE author_id IS NOT NULL").run();
    expect((await getLibrary(env.DB, AUTHOR)).tracks.map((t) => t.id)).toEqual(["tech"]);
    expect((await getDomainSettings(env.DB, AUTHOR)).domains.map((d) => d.id)).toEqual(["be"]);
    await expect(getLibraryTopic(env.DB, AUTHOR, TOPIC)).rejects.toEqual(notFound);
  });
});

describe("the empty `mine` track", () => {
  it("shows no heading or entry anywhere", async () => {
    expect((await getLibrary(env.DB, GUEST)).tracks.map((t) => t.id)).toEqual(["tech"]);
    expect((await getDomainSettings(env.DB, GUEST)).domains.map((d) => d.trackId)).toEqual(["tech"]);
    expect((await getProgress(env.DB, GUEST, NOW)).domains.map((d) => d.id)).toEqual(["be"]);
    expect((await getToday(env.DB, GUEST, NOW)).lessons.map((l) => l.trackId)).toEqual(["tech"]);
    expect(JSON.stringify(await getReminderPlan(env.DB, GUEST, NOW))).not.toContain("mine");
  });
});
