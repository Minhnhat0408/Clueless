// The VISIBILITY RULE (services/domain-filter.ts), one clause at a time. A user studies and sees a domain only when it
// is not taken down and: they wrote it and have not removed it, or it is a seed domain and they are the app owner, or it
// is not owner-only and they joined it. Every case goes through both kinds of predicate: the one on `domains` rows
// (settings, progress, library) and the one on topic rows (due count, review queue, test).
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { newState, serializeCard } from "../../src/core/fsrs";
import { buildReminder } from "../../src/core/reminder";
import { getTopic } from "../../src/worker/services/lessons";
import { getLibrary } from "../../src/worker/services/library";
import { getProgress } from "../../src/worker/services/progress";
import { getReviewQueue } from "../../src/worker/services/review";
import { getDomainSettings, updateDomainSettings } from "../../src/worker/services/settings";
import { getTestToday } from "../../src/worker/services/tests";
import { countDue, getReminderPlan, getToday } from "../../src/worker/services/today";

const NOW = new Date("2026-12-16T01:00:00.000Z");
const PAST = "2000-01-01T00:00:00.000Z";
const OWNER = 1;
const AUTHOR = 2;
const MEMBER = 3;
const OTHER = 4;
const p = (sql: string, ...binds: unknown[]) => env.DB.prepare(sql).bind(...binds);

/** One domain `d` with a written lesson `t`, a card and a question; every user has completed it and has the card due. */
async function course(over: { authorId?: number; ownerOnly?: number; visibility?: string } = {}) {
  const author = over.authorId ?? null;
  await env.DB.batch([
    p("INSERT INTO tracks (id, name, lessons_per_day, order_index) VALUES ('tr', 'Track', 1, 0)"),
    p(
      `INSERT INTO domains (id, track_id, name, order_index, lessons_per_day, owner_only, author_id, visibility, share_slug)
       VALUES ('d', 'tr', 'Course', 1, 1, ?, ?, ?, 'slug-d')`,
      over.ownerOnly ?? 0, author, over.visibility ?? "private",
    ),
    p(
      `INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json, author_id)
       VALUES ('t', 'd', 'Lesson', 1, '# L', '["?"]', '[]', ?)`,
      author,
    ),
    p("INSERT INTO cards (id, topic_id, kind, front, back, author_id) VALUES ('c', 't', 'qa', 'f', 'b', ?)", author),
    p(
      `INSERT INTO questions (id, topic_id, kind, prompt, choices_json, answer_index, explanation, author_id)
       VALUES ('q', 't', 'mcq', 'p', '["a","b"]', 0, 'e', ?)`,
      author,
    ),
  ]);
  const state = serializeCard(await newState("c", new Date(PAST)));
  await env.DB.batch(
    [OWNER, AUTHOR, MEMBER, OTHER].flatMap((uid) => [
      p(
        "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (?, 't', ?, ?, '2000-01-01')",
        uid, PAST, PAST,
      ),
      p("INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day) VALUES (?, 'c', ?, ?, '2000-01-01')", uid, state, PAST),
    ]),
  );
}

const membership = (uid: number, joined = 1, enabled = 1) =>
  p("INSERT INTO user_domains (user_id, domain_id, enabled, joined) VALUES (?, 'd', ?, ?)", uid, enabled, joined).run();
const set = (column: "removed_at" | "taken_down_at") => p(`UPDATE domains SET ${column} = ? WHERE id = 'd'`, PAST).run();

/** What every screen shows `uid` of the domain; all true or all false, so no predicate can disagree with another. */
async function screens(uid: number) {
  const reminder = (await getReminderPlan(env.DB, uid, NOW)).plan;
  const today = await getToday(env.DB, uid, NOW);
  return {
    settings: (await getDomainSettings(env.DB, uid)).domains.length === 1,
    library: (await getLibrary(env.DB, uid)).tracks.length === 1,
    progress: (await getProgress(env.DB, uid, NOW)).domains.length === 1,
    lesson: await getTopic(env.DB, uid, "t").then(() => true, () => false),
    due: (await countDue(env.DB, uid, NOW)) === 1,
    queue: (await getReviewQueue(env.DB, uid, NOW, 10)).length === 1,
    test: (await getTestToday(env.DB, uid, NOW)).length === 1,
    today: today.reviews.due === 1,
    reminder: reminder.reviews.due === 1,
  };
}
const all = (seen: boolean) =>
  Object.fromEntries(
    ["settings", "library", "progress", "lesson", "due", "queue", "test", "today", "reminder"].map((k) => [k, seen]),
  );

beforeEach(async () => {
  const tables = ["tracks", "domains", "topics", "cards", "questions", "users", "topic_progress", "card_state", "review_log",
    "question_state", "test_attempts", "settings", "day_flags", "user_domains"];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.batch(
    [OWNER, AUTHOR, MEMBER, OTHER].map((id) =>
      p("INSERT INTO users (id, email, created_at, is_owner) VALUES (?, ?, ?, ?)", id, `u${id}@x`, PAST, id === OWNER ? 1 : 0),
    ),
  );
});

describe("a user who has joined nothing", () => {
  it.each(["public", "link"])("sees nothing of a %s domain: sharing gives no access here", async (visibility) => {
    await course({ visibility });
    expect(await screens(OTHER)).toEqual(all(false));
  });

  it("is not let in by a row that only holds a switch (joined = 0)", async () => {
    await course({ visibility: "public" });
    await membership(OTHER, 0);
    expect(await screens(OTHER)).toEqual(all(false));
  });

  it("gets an empty plan, not an error", async () => {
    await course({ visibility: "public" });
    await env.DB.batch([p("DELETE FROM topic_progress"), p("DELETE FROM card_state")]);
    const empty = {
      reviews: { due: 0 },
      test: { remaining: 0 },
      lessons: [],
      pausedNewLessons: false,
      lowRunway: [],
      streak: 0,
      revival: null,
    };
    expect(await getToday(env.DB, OTHER, NOW)).toMatchObject(empty);
    const { plan } = await getReminderPlan(env.DB, OTHER, NOW);
    expect(plan).toMatchObject(empty);
    for (const kind of ["morning", "evening"] as const) expect(buildReminder(kind, plan, false, 0)).toBeNull();
    expect(await getLibrary(env.DB, OTHER)).toEqual({ tracks: [] });
    expect(await getDomainSettings(env.DB, OTHER)).toEqual({ domains: [] });
  });
});

describe("joined", () => {
  it.each([
    ["a seed domain", {}],
    ["a public course", { authorId: AUTHOR, visibility: "public" }],
    ["a course made private again", { authorId: AUTHOR, visibility: "private" }],
  ])("studies %s", async (_name, over) => {
    await course(over);
    await membership(MEMBER);
    expect(await screens(MEMBER)).toEqual(all(true));
    expect(await screens(OTHER)).toEqual(all(false));
  });

  it("lets the app owner study someone else's course like anyone else", async () => {
    await course({ authorId: AUTHOR, visibility: "public" });
    await membership(OWNER);
    expect(await screens(OWNER)).toEqual(all(true));
  });

  it("keeps a course its author removed; the author loses it, even with a row of their own", async () => {
    await course({ authorId: AUTHOR });
    await membership(MEMBER);
    await membership(AUTHOR);
    await set("removed_at");
    expect(await screens(MEMBER)).toEqual(all(true));
    expect(await screens(AUTHOR)).toEqual(all(false));
  });

  it("can switch it off, which hides it from studying but not from the lists, and never leaves it", async () => {
    await course({ visibility: "public" });
    await membership(MEMBER);
    await updateDomainSettings(env.DB, MEMBER, [{ id: "d", enabled: false, lessonsPerDay: 1 }]);
    expect(await screens(MEMBER)).toEqual({ ...all(true), due: false, queue: false, test: false, today: false, reminder: false });
    expect(await p("SELECT enabled, joined FROM user_domains WHERE user_id = ?", MEMBER).first()).toEqual({ enabled: 0, joined: 1 });
    await updateDomainSettings(env.DB, MEMBER, [{ id: "d", enabled: true, lessonsPerDay: 1 }]);
    expect(await screens(MEMBER)).toEqual(all(true));
  });
});

describe("own course", () => {
  it("needs no membership, and nobody else sees it, the app owner included", async () => {
    await course({ authorId: AUTHOR });
    expect(await screens(AUTHOR)).toEqual(all(true));
    expect(await screens(OWNER)).toEqual(all(false));
    expect(await screens(OTHER)).toEqual(all(false));
  });

  it("is gone for the author once removed", async () => {
    await course({ authorId: AUTHOR });
    await set("removed_at");
    expect(await screens(AUTHOR)).toEqual(all(false));
  });

  it("can be switched off by its author", async () => {
    await course({ authorId: AUTHOR });
    await membership(AUTHOR, 0, 0);
    expect(await screens(AUTHOR)).toEqual({ ...all(true), due: false, queue: false, test: false, today: false, reminder: false });
  });
});

describe("seed domains are the app owner's", () => {
  it.each([0, 1])("studies one with owner_only = %i without a membership", async (ownerOnly) => {
    await course({ ownerOnly });
    expect(await screens(OWNER)).toEqual(all(true));
    expect(await screens(OTHER)).toEqual(all(false));
  });

  it("is not hidden from the owner by a row with joined = 0", async () => {
    await course({ visibility: "public" });
    await membership(OWNER, 0);
    expect(await screens(OWNER)).toEqual(all(true));
  });

  it("can still be switched off by the owner", async () => {
    await course();
    await membership(OWNER, 0, 0);
    expect(await screens(OWNER)).toEqual({ ...all(true), due: false, queue: false, test: false, today: false, reminder: false });
  });
});

describe("owner-only domain", () => {
  it("beats a stale membership", async () => {
    await course({ ownerOnly: 1 });
    await membership(MEMBER);
    expect(await screens(MEMBER)).toEqual(all(false));
  });
});

describe("taken down", () => {
  it.each([
    ["its author", { authorId: AUTHOR }, AUTHOR],
    ["a member", { authorId: AUTHOR }, MEMBER],
    ["the app owner, for an owner-only domain", { ownerOnly: 1 }, OWNER],
    ["the app owner, for a shared seed domain", {}, OWNER],
  ])("is hidden from %s", async (_name, over, uid) => {
    await course(over);
    await membership(MEMBER);
    await set("taken_down_at");
    expect(await screens(uid)).toEqual(all(false));
  });
});

describe("GET /api/settings/domains: canLeave and slug", () => {
  it.each([
    ["a joined seed domain", {}, MEMBER, true],
    ["a joined course", { authorId: AUTHOR }, MEMBER, true],
    ["an own course", { authorId: AUTHOR }, AUTHOR, false],
    ["the owner's private domain", { ownerOnly: 1 }, OWNER, false],
    ["a shared seed domain, for the app owner", {}, OWNER, false],
    ["a joined course, for the app owner", { authorId: AUTHOR }, OWNER, true],
  ])("for %s", async (_name, over, uid, canLeave) => {
    await course(over);
    await membership(MEMBER);
    if (uid === OWNER && canLeave) await membership(OWNER);
    expect((await getDomainSettings(env.DB, uid)).domains).toMatchObject([{ id: "d", canLeave, slug: "slug-d" }]);
  });
});
