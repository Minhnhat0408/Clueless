// Migration 0008 (course catalog) on a database that already has users and progress: what each user keeps, and that the
// app owner's Today, due cards and streak are the same before and after. The expected owner values were captured by
// running the pre-0008 services on this same fixture.
import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll, describe, expect, it } from "vitest";
import { newState, serializeCard } from "../../src/core/fsrs";
import { getReviewQueue } from "../../src/worker/services/review";
import { getDomainSettings } from "../../src/worker/services/settings";
import { countDue, getToday, loadStreak } from "../../src/worker/services/today";

const NOW = new Date("2026-12-16T01:00:00.000Z"); // Wed, study day 2026-12-16
const PAST = "2026-12-01T00:00:00.000Z";
const OWNER = 1;
const DISABLED = 2;
const NO_ROW = 3;
const p = (sql: string, ...binds: unknown[]) => env.DB.prepare(sql).bind(...binds);

const DOMAINS = [
  // id, track, owner_only (as seeded before 0008), lessons_per_day
  ["be", "tech", 0, 1],
  ["sd", "tech", 0, 1],
  ["aws", "aws", 0, 2],
  ["jp-biz", "jp", 1, 1],
] as const;

/** A database at migration 0007 with content and progress. */
async function preCatalogDatabase() {
  const { results } = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
  ).all<{ name: string }>();
  await env.DB.batch(results.map((t) => env.DB.prepare(`DROP TABLE "${t.name}"`)));
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS.filter((m) => m.name < "0008"));

  const stmts = [
    p("INSERT INTO users (id, email, created_at, is_owner) VALUES (?, 'owner@x', ?, 1)", OWNER, PAST),
    p("INSERT INTO users (id, email, created_at) VALUES (?, 'off@x', ?)", DISABLED, PAST),
    p("INSERT INTO users (id, email, created_at) VALUES (?, 'new@x', ?)", NO_ROW, PAST),
    ...["tech", "aws", "jp"].map((id, i) =>
      p("INSERT INTO tracks (id, name, lessons_per_day, order_index) VALUES (?, ?, 1, ?)", id, id, i),
    ),
  ];
  for (const [i, [id, track, ownerOnly, perDay]] of DOMAINS.entries()) {
    stmts.push(
      p(
        "INSERT INTO domains (id, track_id, name, order_index, lessons_per_day, owner_only) VALUES (?, ?, ?, ?, ?, ?)",
        id, track, id, i, perDay, ownerOnly,
      ),
    );
    // Two topics a domain: the first completed by the owner (cards due, a test question), the second still open.
    for (const n of [1, 2]) {
      const topic = `${id}-t${n}`;
      stmts.push(
        p(
          `INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json)
           VALUES (?, ?, ?, ?, '# L', '["?"]', '[]')`,
          topic, id, topic, n,
        ),
        ...[1, 2].map((c) =>
          p("INSERT INTO cards (id, topic_id, kind, front, back) VALUES (?, ?, 'qa', 'f', 'b')", `${topic}-c${c}`, topic),
        ),
        p(
          `INSERT INTO questions (id, topic_id, kind, prompt, choices_json, answer_index, explanation)
           VALUES (?, ?, 'mcq', 'p', '["a","b"]', 0, 'e')`,
          `${topic}-q1`, topic,
        ),
      );
    }
    stmts.push(
      p(
        "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, ?, ?, ?, '2026-12-01')",
        OWNER, `${id}-t1`, PAST, PAST,
      ),
      // c1 is in the schedule and due; c2 waits to be introduced.
      p(
        "INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day) VALUES (?, ?, ?, ?, '2026-12-01')",
        OWNER, `${id}-t1-c1`, serializeCard(await newState(`${id}-t1-c1`, new Date(PAST))), PAST,
      ),
    );
  }
  // Streak: Fri 11, Mon 14, Tue 15.
  for (const day of ["2026-12-11", "2026-12-14", "2026-12-15"]) {
    stmts.push(
      p(
        `INSERT INTO review_log (user_id, client_review_id, card_id, rating, reviewed_at, study_day)
         VALUES (?, ?, 'be-t1-c1', 3, ?, ?)`,
        OWNER, `r-${day}`, `${day}T01:00:00.000Z`, day,
      ),
    );
  }
  stmts.push(
    p("INSERT INTO user_domains (user_id, domain_id, enabled, lessons_per_day) VALUES (?, 'sd', 0, NULL)", OWNER),
    p("INSERT INTO user_domains (user_id, domain_id, enabled, lessons_per_day) VALUES (?, 'aws', 1, 1)", OWNER),
    p("INSERT INTO user_domains (user_id, domain_id, enabled, lessons_per_day) VALUES (?, 'be', 0, 3)", DISABLED),
  );
  await env.DB.batch(stmts);
}

async function ownerSnapshot() {
  return {
    due: await countDue(env.DB, OWNER, NOW),
    streak: await loadStreak(env.DB, OWNER, "2026-12-16"),
    today: await getToday(env.DB, OWNER, NOW),
    dueAfterToday: await countDue(env.DB, OWNER, NOW),
    queue: (await getReviewQueue(env.DB, OWNER, NOW, 50)).map((c) => c.cardId),
  };
}

/** What the services before 0008 returned for the owner on this fixture (`sd` switched off, `aws` at 1 lesson a day). */
const OWNER_BEFORE = {
  due: 3,
  streak: 3,
  today: {
    studyDay: "2026-12-16",
    reviews: { due: 6, remainingCap: 150, done: 0 },
    test: { remaining: 3 },
    lessons: [
    { domainId: "be", domainName: "be", trackId: "tech", trackName: "tech", topic: { id: "be-t2", title: "be-t2", domainName: "be" }, doneForToday: false },
    { domainId: "aws", domainName: "aws", trackId: "aws", trackName: "aws", topic: { id: "aws-t2", title: "aws-t2", domainName: "aws" }, doneForToday: false },
    { domainId: "jp-biz", domainName: "jp-biz", trackId: "jp", trackName: "jp", topic: { id: "jp-biz-t2", title: "jp-biz-t2", domainName: "jp-biz" }, doneForToday: false },
    ],
    pausedNewLessons: false,
    pauseReason: null,
    busy: false,
    lowRunway: [{ domainId: "be", remainingTopics: 1 }, { domainId: "aws", remainingTopics: 1 }, { domainId: "jp-biz", remainingTopics: 1 }],
    streak: 3,
    revival: null,
    revivedDay: null,
  },
  dueAfterToday: 6,
  queue: ["aws-t1-c1", "be-t1-c1", "jp-biz-t1-c1", "aws-t1-c2", "be-t1-c2", "jp-biz-t1-c2"],
};

describe("migration 0008 on a database with users", () => {
  beforeAll(async () => {
    await preCatalogDatabase();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  });

  it("leaves the app owner's Today, due cards and streak as they were", async () => {
    expect(await ownerSnapshot()).toEqual(OWNER_BEFORE);
  });

  it("joins every existing user to Backend and keeps their switch and lessons a day", async () => {
    const { results } = await env.DB.prepare(
      "SELECT user_id, domain_id, enabled, joined, lessons_per_day, joined_at IS NOT NULL AS stamped FROM user_domains ORDER BY user_id, domain_id",
    ).all();
    expect(results).toEqual([
      { user_id: OWNER, domain_id: "aws", enabled: 1, joined: 0, lessons_per_day: 1, stamped: 0 },
      { user_id: OWNER, domain_id: "be", enabled: 1, joined: 1, lessons_per_day: null, stamped: 1 },
      { user_id: OWNER, domain_id: "sd", enabled: 0, joined: 0, lessons_per_day: null, stamped: 0 },
      { user_id: DISABLED, domain_id: "be", enabled: 0, joined: 1, lessons_per_day: 3, stamped: 1 },
      { user_id: NO_ROW, domain_id: "be", enabled: 1, joined: 1, lessons_per_day: null, stamped: 1 },
    ]);
  });

  it("makes every other seed domain the owner's alone", async () => {
    const { results } = await env.DB.prepare("SELECT id, owner_only, visibility FROM domains ORDER BY id").all();
    expect(results).toEqual([
      { id: "aws", owner_only: 1, visibility: "private" },
      { id: "be", owner_only: 0, visibility: "private" },
      { id: "jp-biz", owner_only: 1, visibility: "private" },
      { id: "sd", owner_only: 1, visibility: "private" },
    ]);
  });

  it("names the app owner, as the author of the seed courses, and nobody else", async () => {
    const { results } = await env.DB.prepare("SELECT id, display_name FROM users ORDER BY id").all();
    expect(results).toEqual([
      { id: OWNER, display_name: "MinhMatMong" },
      { id: DISABLED, display_name: null },
      { id: NO_ROW, display_name: null },
    ]);
  });

  it("shows the others what they had of Backend: joined and on, or joined and still off", async () => {
    expect((await getToday(env.DB, NO_ROW, NOW)).lessons.map((l) => l.domainId)).toEqual(["be"]);
    expect((await getDomainSettings(env.DB, DISABLED)).domains).toMatchObject([{ id: "be", enabled: false, lessonsPerDay: 3 }]);
    expect((await getToday(env.DB, DISABLED, NOW)).lessons).toEqual([]);
  });
});
