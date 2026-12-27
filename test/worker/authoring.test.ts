// Lessons written over MCP: drafts, publishing, removal. Every function is scoped to the author.
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { ContentBundle } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import { AUTHORED_TRACK_ID, AUTHORING_LIMITS, type LessonPayload } from "../../src/core/authoring";
import app from "../../src/worker/index";
import {
  createCourse,
  discardDraft,
  getAuthoredLesson,
  getAuthoring,
  getWeakCards,
  publishDrafts,
  removeCourse,
  removeLesson,
  saveDraft,
  updateCourseInfo,
  updateCourseSettings,
} from "../../src/worker/services/authoring";
import { setDisplayName } from "../../src/worker/services/account";
import type { CourseSettings } from "../../src/core/catalog";
import { completeTopic, getTopic, startTopic } from "../../src/worker/services/lessons";
import { getLibrary, getLibraryTopic } from "../../src/worker/services/library";
import { getReviewQueue } from "../../src/worker/services/review";
import { getToday } from "../../src/worker/services/today";

const BUNDLE: ContentBundle = {
  tracks: [
    { id: "tech", name: "Tech", order: 0 },
    { id: AUTHORED_TRACK_ID, name: "Mine", order: 9 },
  ],
  domains: [{ id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 }],
  topics: [
    { id: "seed-1", domain: "be", title: "Seed", order: 1, sources: [], preQuestions: ["?"], lessonMd: "seed body", links: [] },
  ],
  cards: [{ id: "seed-1-c01", topic: "seed-1", kind: "qa", front: "f", back: "b" }],
  questions: [],
};

const NOW = new Date("2026-12-16T01:00:00.000Z");
const LATER = new Date("2026-12-17T01:00:00.000Z");
const USER = 1;
const OTHER = 2;
const db = env.DB;
const p = (sql: string, ...binds: unknown[]) => db.prepare(sql).bind(...binds);
const all = async <T = Record<string, unknown>>(sql: string, ...binds: unknown[]) => (await p(sql, ...binds).all<T>()).results;
const status = (code: number) => expect.objectContaining({ status: code });

const card = (ref: string, front = `front ${ref}`) => ({ ref, kind: "qa" as const, front, back: `back ${ref}` });
const mcq = (ref: string, relatedCards?: string[]) => ({
  ref,
  kind: "mcq" as const,
  prompt: "Which one?",
  choices: ["alpha", "beta", "gamma", "delta"],
  answerIndex: 1,
  explanation: "Because beta.",
  ...(relatedCards ? { relatedCards } : {}),
});
const free = (ref: string) => ({
  ref,
  kind: "free" as const,
  prompt: "Explain it.",
  modelAnswer: "An explanation.",
  rubric: ["names the thing", "gives a reason"],
});
const lesson = (over: Partial<LessonPayload> = {}): LessonPayload => ({
  title: "Indexes",
  sources: ["https://example.com/doc"],
  preQuestions: ["What is an index?"],
  body: "## Indexes\n\nAn index speeds up lookups.",
  cards: [card("c01"), card("c02")],
  questions: [mcq("q01", ["c01"]), free("q02")],
  ...over,
});

async function save(courseId: string, over: Partial<LessonPayload> = {}, lessonId?: string, uid = USER) {
  const res = await saveDraft(db, uid, { courseId, lessonId, lesson: lesson(over) }, NOW);
  if (!res.ok) throw new Error(res.problems.join("; "));
  return res.lessonId;
}
async function problemsOf(courseId: string, input: LessonPayload, lessonId?: string): Promise<string> {
  const res = await saveDraft(db, USER, { courseId, lessonId, lesson: input }, NOW);
  expect(res.ok).toBe(false);
  return res.ok ? "" : res.problems.join("\n");
}
/** The drafts as the user has them on screen: ids plus their current versions. */
async function seen(ids: string[]) {
  const drafts = await all("SELECT topic_id, updated_at FROM lesson_drafts");
  const at = new Map((drafts as { topic_id: string; updated_at: string }[]).map((d) => [d.topic_id, d.updated_at]));
  return ids.map((id) => ({ id, version: at.get(id) ?? "none" }));
}
async function published(over: Partial<LessonPayload> = {}, uid = USER) {
  const course = await createCourse(db, uid, "Databases");
  const id = await save(course.id, over, undefined, uid);
  expect(await publishDrafts(db, uid, await seen([id]))).toEqual({ ok: true, published: [id] });
  return { course, id };
}
const study = async (id: string) => {
  await startTopic(db, USER, id, ["a guess"], NOW);
  await completeTopic(db, USER, id, NOW);
};

beforeEach(async () => {
  const tables = ["tracks", "domains", "topics", "cards", "questions", "lesson_drafts", "users", "topic_progress", "card_state",
    "review_log", "question_state", "test_attempts", "settings", "day_flags", "user_domains", "card_flags"];
  await db.batch(tables.map((t) => db.prepare(`DELETE FROM ${t}`)));
  await db.batch(toSeedSql(BUNDLE, 1).map((s) => db.prepare(s)));
  await db.batch(
    [USER, OTHER].map((id) =>
      p("INSERT INTO users (id, email, created_at, is_owner) VALUES (?, ?, '2026-12-01T00:00:00.000Z', ?)", id, `u${id}@x`, id === USER ? 1 : 0),
    ),
  );
});

describe("courses", () => {
  it("creates a hidden course that appears after the first publish", async () => {
    const course = await createCourse(db, USER, "  Databases ");
    expect(course).toEqual({ id: expect.stringMatching(/^u1-d-/), name: "Databases" });
    expect(await all("SELECT track_id, retired, removed_at, lessons_per_day, author_id FROM domains WHERE id = ?", course.id)).toEqual([
      { track_id: AUTHORED_TRACK_ID, retired: 1, removed_at: null, lessons_per_day: 1, author_id: USER },
    ]);
    expect((await getAuthoring(db, USER)).courses).toEqual([
      { ...course, summary: "", description: "", language: "", visibility: "private", slug: null, learners: 0, lessons: [] },
    ]);
    const id = await save(course.id);
    await publishDrafts(db, USER, await seen([id]));
    expect(await all("SELECT retired FROM domains WHERE id = ?", course.id)).toEqual([{ retired: 0 }]);
  });

  it("returns the existing course when the name is reused, per user", async () => {
    const a = await createCourse(db, USER, "Same");
    expect(await createCourse(db, USER, "Same ")).toEqual(a);
    expect((await createCourse(db, OTHER, "Same")).id).not.toBe(a.id);
  });

  it.each(["", "   ", "x".repeat(AUTHORING_LIMITS.courseName + 1), "two\nlines", "bell\u0007", "{漢字|かんじ|kanji}"])(
    "rejects the name %j",
    async (name) => {
      await expect(createCourse(db, USER, name)).rejects.toEqual(status(400));
    },
  );

  it("caps the number of courses", async () => {
    for (let i = 0; i < AUTHORING_LIMITS.courses; i++) await createCourse(db, USER, `c${i}`);
    await expect(createCourse(db, USER, "one more")).rejects.toEqual(status(400));
    expect((await createCourse(db, USER, "c0")).name).toBe("c0");
  });
});

describe("drafts", () => {
  it("reports every content problem at once and stores nothing", async () => {
    const course = await createCourse(db, USER, "Databases");
    const problems = await problemsOf(course.id, lesson({ title: "", body: "[[seed-1]] [[u9-l-nope]]" }));
    expect(problems.length).toBeGreaterThan(0);
    expect(await all("SELECT * FROM lesson_drafts")).toEqual([]);
  });

  it("links only to the author's own lessons and drafts, never to itself", async () => {
    const course = await createCourse(db, USER, "Databases");
    const theirs = await published({}, OTHER);
    for (const target of ["seed-1", theirs.id, "u1-l-missing"]) {
      expect(await problemsOf(course.id, lesson({ body: `See [[${target}]].` }))).toContain(target);
    }
    const first = await save(course.id);
    const second = await save(course.id, { body: `See [[${first}|indexes]].` });
    expect(await problemsOf(course.id, lesson({ body: `See [[${second}]].` }), second)).toContain(second);
  });

  it("orders after everything already in the course and keeps the order on overwrite", async () => {
    const { course, id } = await published();
    const second = await save(course.id);
    const third = await save(course.id);
    await save(course.id, { title: "Again" }, second);
    const lessons = (await getAuthoring(db, USER)).courses[0]!.lessons;
    expect(lessons.map((l) => [l.id, l.order, l.state])).toEqual([
      [id, 1, "live"],
      [second, 2, "draft"],
      [third, 3, "draft"],
    ]);
    expect(lessons[1]).toMatchObject({ title: "Again", cards: 2, questions: 2, draftUpdatedAt: expect.any(String) });
  });

  it("is invisible to Today, Library, the lesson pages and Review until published, also as an edit", async () => {
    const { course, id } = await published();
    await study(id);
    const snapshot = async () =>
      JSON.stringify([
        await getToday(db, USER, LATER),
        await getLibrary(db, USER),
        await getTopic(db, USER, id),
        await getReviewQueue(db, USER, LATER, 50),
      ]);
    const before = await snapshot();
    await save(course.id, { title: "Edited title", body: "new body", cards: [card("c01", "new front"), card("c09")] }, id);
    const other = await save(course.id, { title: "Unpublished" });
    expect(await snapshot()).toBe(before);
    await expect(getTopic(db, USER, other)).rejects.toEqual(status(404));
    await expect(getLibraryTopic(db, USER, other)).rejects.toEqual(status(404));
    expect(await getAuthoredLesson(db, USER, id)).toMatchObject({ state: "edited", lesson: { title: "Edited title" } });
  });

  it("reads a live lesson back in the shape it was written in", async () => {
    const written = lesson({ section: "Basics", cards: [{ ...card("c01"), extra: "more" }, card("c02")] });
    const { course, id } = await published(written);
    const detail = await getAuthoredLesson(db, USER, id);
    expect(detail).toEqual({ id, courseId: course.id, courseName: "Databases", order: 1, state: "live", draftUpdatedAt: null, lesson: written });
    expect(await saveDraft(db, USER, { courseId: course.id, lessonId: id, lesson: detail.lesson }, LATER)).toEqual({
      ok: true,
      lessonId: id,
      state: "edited",
    });
  });

  it("gives every save of a draft a later updatedAt, also within one millisecond", async () => {
    const course = await createCourse(db, USER, "Databases");
    const id = await save(course.id);
    await Promise.all([save(course.id, { title: "a" }, id), save(course.id, { title: "b" }, id)]);
    expect(await all("SELECT updated_at FROM lesson_drafts")).toEqual([
      { updated_at: new Date(NOW.getTime() + 2).toISOString() },
    ]);
  });

  it("caps live lessons and drafts together, without blocking edits", async () => {
    const { course, id } = await published();
    await db.batch(
      Array.from({ length: AUTHORING_LIMITS.lessons - 1 }, (_, i) =>
        p("INSERT INTO lesson_drafts VALUES (?, ?, ?, 1, '{}', 'x', 'x')", `u1-l-fill${i}`, USER, course.id),
      ),
    );
    expect(await problemsOf(course.id, lesson())).toContain(String(AUTHORING_LIMITS.lessons));
    expect((await saveDraft(db, USER, { courseId: course.id, lessonId: id, lesson: lesson() }, NOW)).ok).toBe(true);
  });
});

describe("publishing", () => {
  it("writes the topic and its items as the author's, without seed_rev or progress rows", async () => {
    const course = await createCourse(db, USER, "Databases");
    const a = await save(course.id);
    const b = await save(course.id, { body: `After [[${a}]].` });
    expect(await publishDrafts(db, USER, await seen([a, b]))).toEqual({ ok: true, published: [a, b] });
    expect(await all("SELECT author_id, seed_rev, retired, planned, links_json FROM topics WHERE id = ?", b)).toEqual([
      { author_id: USER, seed_rev: null, retired: 0, planned: 0, links_json: JSON.stringify([a]) },
    ]);
    expect(await all("SELECT id, author_id, seed_rev FROM cards WHERE topic_id = ?", a)).toEqual([
      { id: `${a}-c01`, author_id: USER, seed_rev: null },
      { id: `${a}-c02`, author_id: USER, seed_rev: null },
    ]);
    expect(await all("SELECT id, answer_index, related_card_ids_json FROM questions WHERE topic_id = ? ORDER BY id", a)).toEqual([
      { id: `${a}-q01`, answer_index: 1, related_card_ids_json: JSON.stringify([`${a}-c01`]) },
      { id: `${a}-q02`, answer_index: null, related_card_ids_json: null },
    ]);
    expect(await all("SELECT * FROM lesson_drafts")).toEqual([]);
    for (const table of ["topic_progress", "card_state", "question_state"]) expect(await all(`SELECT * FROM ${table}`)).toEqual([]);
    expect((await getLibraryTopic(db, USER, b)).backlinks).toEqual([]);
    expect((await getLibraryTopic(db, USER, a)).backlinks.map((t) => t.id)).toEqual([b]);
  });

  it("publishes all or nothing", async () => {
    const course = await createCourse(db, USER, "Databases");
    const a = await save(course.id);
    const b = await save(course.id, { body: `After [[${a}]].` });
    expect(await publishDrafts(db, USER, await seen([b]))).toEqual({ ok: false, problems: [{ lessonId: b, problems: [expect.stringContaining(a)] }] });
    expect(await all("SELECT id FROM topics WHERE author_id = ?", USER)).toEqual([]);

    await db.exec("CREATE TRIGGER boom BEFORE DELETE ON lesson_drafts BEGIN SELECT RAISE(ABORT, 'boom'); END");
    try {
      await expect(publishDrafts(db, USER, await seen([a, b]))).rejects.toThrow("boom");
    } finally {
      await db.exec("DROP TRIGGER boom");
    }
    expect(await all("SELECT id FROM topics WHERE author_id = ?", USER)).toEqual([]);
    expect(await all("SELECT id FROM cards WHERE author_id = ?", USER)).toEqual([]);
    expect(await all("SELECT retired FROM domains WHERE id = ?", course.id)).toEqual([{ retired: 1 }]);
  });

  it("never publishes a version saved after validation", async () => {
    const course = await createCourse(db, USER, "Databases");
    const a = await save(course.id);
    const b = await save(course.id);
    let batches = 0;
    // The second batch is the write: the AI saves again right before it (same clock reading as the first save).
    const racing = {
      prepare: (sql: string) => db.prepare(sql),
      batch: async (stmts: D1PreparedStatement[]) => {
        if (++batches === 2) await save(course.id, { title: "unseen" }, b);
        return db.batch(stmts);
      },
    } as unknown as D1Database;
    const res = await publishDrafts(racing, USER, await seen([a, b]));
    expect(res.ok).toBe(false);
    expect(await all("SELECT id FROM topics WHERE author_id = ?", USER)).toEqual([]);
    expect(await all("SELECT topic_id FROM lesson_drafts")).toHaveLength(2);
  });

  it("refuses a draft that was saved again after the user opened it", async () => {
    const course = await createCourse(db, USER, "Databases");
    const id = await save(course.id);
    const { draftUpdatedAt } = await getAuthoredLesson(db, USER, id);
    await save(course.id, { title: "unseen" }, id);
    const res = await publishDrafts(db, USER, [{ id, version: draftUpdatedAt! }]);
    expect(res).toEqual({ ok: false, problems: [{ lessonId: id, problems: [expect.stringContaining("changed after you opened it")] }] });
    expect(await all("SELECT id FROM topics WHERE author_id = ?", USER)).toEqual([]);
    expect((await publishDrafts(db, USER, await seen([id]))).ok).toBe(true);
  });

  it("handles the largest publish set in one go", async () => {
    const course = await createCourse(db, USER, "Databases");
    const ids: string[] = [];
    for (let i = 0; i < 20; i++) ids.push(await save(course.id));
    expect((await publishDrafts(db, USER, await seen(ids))).ok).toBe(true);
    expect(await all("SELECT COUNT(*) AS n FROM cards WHERE author_id = ?", USER)).toEqual([{ n: 40 }]);
    await expect(publishDrafts(db, USER, await seen([...ids, "one-more"]))).rejects.toEqual(status(400));
  });

  it("keeps history of kept refs, retires dropped ones and introduces new cards of a completed lesson", async () => {
    const { course, id } = await published();
    await study(id);
    const stateOf = () => all("SELECT * FROM card_state WHERE card_id = ?", `${id}-c01`);
    const before = await stateOf();
    expect(before).toHaveLength(1);
    await save(course.id, { cards: [card("c01", "rewritten"), card("c03")], questions: [mcq("q01")] }, id);
    expect((await publishDrafts(db, USER, await seen([id]))).ok).toBe(true);
    expect(await stateOf()).toEqual(before);
    expect(await all("SELECT id, front, retired FROM cards WHERE topic_id = ? ORDER BY id", id)).toEqual([
      { id: `${id}-c01`, front: "rewritten", retired: 0 },
      { id: `${id}-c02`, front: "front c02", retired: 1 },
      { id: `${id}-c03`, front: "front c03", retired: 0 },
    ]);
    expect(await all("SELECT id, retired, related_card_ids_json FROM questions WHERE topic_id = ? ORDER BY id", id)).toEqual([
      { id: `${id}-q01`, retired: 0, related_card_ids_json: null },
      { id: `${id}-q02`, retired: 1, related_card_ids_json: null },
    ]);
    await getToday(db, USER, LATER);
    expect(await all("SELECT card_id FROM card_state WHERE card_id = ?", `${id}-c03`)).toHaveLength(1);
    const queue = (await getReviewQueue(db, USER, new Date("2027-01-16T01:00:00.000Z"), 50)).map((c) => c.cardId);
    expect(queue).toContain(`${id}-c03`);
    expect(queue).not.toContain(`${id}-c02`);
  });

  it("refuses to reuse a retired ref or to change the kind of a kept one", async () => {
    const { course, id } = await published();
    await save(course.id, { cards: [card("c01")], questions: [mcq("q01")] }, id);
    await publishDrafts(db, USER, await seen([id]));
    const retired = await problemsOf(course.id, lesson({ cards: [card("c01"), card("c02")], questions: [mcq("q01")] }), id);
    expect(retired).toMatch(/c02.*new ref/);
    const kinds = await problemsOf(
      course.id,
      lesson({ cards: [{ ref: "c01", kind: "cloze", front: "An {{c1::index}} helps.", back: "index" }], questions: [free("q01")] }),
      id,
    );
    expect(kinds).toMatch(/c01/);
    expect(kinds).toMatch(/q01/);
  });

  it("checks retired refs again at publish time", async () => {
    const { course, id } = await published();
    await save(course.id, {}, id);
    await p("UPDATE cards SET retired = 1 WHERE id = ?", `${id}-c02`).run();
    expect(await publishDrafts(db, USER, await seen([id]))).toEqual({
      ok: false,
      problems: [{ lessonId: id, problems: [expect.stringContaining("c02")] }],
    });
  });
});

describe("removing", () => {
  it("discards only a draft", async () => {
    const { course, id } = await published();
    await save(course.id, { title: "Edited" }, id);
    await discardDraft(db, USER, id);
    expect(await getAuthoredLesson(db, USER, id)).toMatchObject({ state: "live", lesson: { title: "Indexes" } });
    await expect(discardDraft(db, USER, id)).rejects.toEqual(status(404));
  });

  it("removes a lesson, keeps progress, and leaves links to it as plain ids", async () => {
    const { course, id } = await published();
    const linking = await save(course.id, { body: `See [[${id}|indexes]].` });
    await publishDrafts(db, USER, await seen([linking]));
    await study(id);
    await save(course.id, {}, id);
    await removeLesson(db, USER, id);
    await expect(removeLesson(db, USER, id)).rejects.toEqual(status(404));
    await expect(getAuthoredLesson(db, USER, id)).rejects.toEqual(status(404));
    await expect(saveDraft(db, USER, { courseId: course.id, lessonId: id, lesson: lesson() }, NOW)).rejects.toEqual(status(404));
    expect(await all("SELECT retired FROM cards WHERE topic_id = ?", id)).toEqual([{ retired: 1 }, { retired: 1 }]);
    expect(await all("SELECT * FROM lesson_drafts")).toEqual([]);
    expect(await all("SELECT * FROM card_state")).toHaveLength(2);
    expect(await getReviewQueue(db, USER, LATER, 50)).toEqual([]);
    expect((await getLibraryTopic(db, USER, linking)).lessonMd).toContain(`[[${id}|indexes]]`);
    const listed = (await getLibrary(db, USER)).tracks.flatMap((t) => t.domains).flatMap((d) => d.topics);
    expect(listed.find((t) => t.id === linking)!.links).toEqual([]);
  });

  it("removes a course with everything in it and frees its name", async () => {
    const { course, id } = await published();
    await save(course.id);
    await removeCourse(db, USER, course.id, NOW);
    await expect(removeCourse(db, USER, course.id, NOW)).rejects.toEqual(status(404));
    expect(await all("SELECT retired, removed_at FROM domains WHERE id = ?", course.id)).toEqual([
      { retired: 1, removed_at: NOW.toISOString() },
    ]);
    expect(await all("SELECT retired FROM topics WHERE id = ?", id)).toEqual([{ retired: 1 }]);
    expect(await all("SELECT * FROM lesson_drafts")).toEqual([]);
    expect((await getAuthoring(db, USER)).courses).toEqual([]);
    await expect(saveDraft(db, USER, { courseId: course.id, lesson: lesson() }, NOW)).rejects.toEqual(status(404));
    expect((await createCourse(db, USER, "Databases")).id).not.toBe(course.id);
  });
});

describe("ownership", () => {
  it("answers another user's rows and seed rows with 404 everywhere", async () => {
    const { course, id } = await published();
    await save(course.id, {}, id);
    const before = JSON.stringify(await getAuthoring(db, USER));
    expect(await getAuthoring(db, OTHER)).toEqual({ courses: [] });
    const own = await createCourse(db, OTHER, "Own");
    for (const [courseId, lessonId] of [[course.id, id], ["be", "seed-1"]] as const) {
      await expect(getAuthoredLesson(db, OTHER, lessonId)).rejects.toEqual(status(404));
      await expect(saveDraft(db, OTHER, { courseId, lesson: lesson() }, NOW)).rejects.toEqual(status(404));
      await expect(saveDraft(db, OTHER, { courseId: own.id, lessonId, lesson: lesson() }, NOW)).rejects.toEqual(status(404));
      await expect(publishDrafts(db, OTHER, await seen([lessonId]))).rejects.toEqual(status(404));
      await expect(discardDraft(db, OTHER, lessonId)).rejects.toEqual(status(404));
      await expect(removeLesson(db, OTHER, lessonId)).rejects.toEqual(status(404));
      await expect(removeCourse(db, OTHER, courseId, NOW)).rejects.toEqual(status(404));
    }
    // The owner gets no more than anyone else from seed content.
    await expect(getAuthoredLesson(db, USER, "seed-1")).rejects.toEqual(status(404));
    await expect(removeCourse(db, USER, "be", NOW)).rejects.toEqual(status(404));
    expect(JSON.stringify(await getAuthoring(db, USER))).toBe(before);
    expect(await all("SELECT retired FROM topics WHERE id IN ('seed-1', ?) ", id)).toEqual([{ retired: 0 }, { retired: 0 }]);
  });
});

describe("sharing", () => {
  const settings = (over: Partial<CourseSettings> = {}): CourseSettings => ({
    name: "Databases",
    summary: "Know why a query is slow",
    description: "For developers.\r\n\r\nIndexes and plans.",
    language: "English",
    visibility: "link",
    ...over,
  });
  const share = (id: string, over: Partial<CourseSettings> = {}) => updateCourseSettings(db, USER, id, settings(over));
  const mine = async () => (await getAuthoring(db, USER)).courses[0]!;
  const join = (courseId: string, uid = OTHER) =>
    p("INSERT INTO user_domains (user_id, domain_id, joined) VALUES (?, ?, 1)", uid, courseId).run();
  const takeDown = (id: string) => p("UPDATE domains SET taken_down_at = 'x' WHERE id = ?", id).run();

  it("needs a display name, complete info and a lesson", async () => {
    const course = await createCourse(db, USER, "Databases");
    await expect(share(course.id)).rejects.toThrow(/display name/);
    await setDisplayName(db, USER, "Ann");
    await expect(share(course.id)).rejects.toThrow(/at least one lesson/);
    const id = await save(course.id);
    await expect(share(course.id)).rejects.toThrow(/at least one lesson/);
    await publishDrafts(db, USER, await seen([id]));
    for (const field of ["summary", "description", "language"] as const) {
      await expect(share(course.id, { [field]: "  " })).rejects.toThrow(new RegExp(field));
    }
    expect(await mine()).toMatchObject({ visibility: "private", slug: null, summary: "" });
    const { slug } = await share(course.id);
    expect(slug).toMatch(/^[0-9a-f]{32}$/);
    expect(await mine()).toMatchObject({ visibility: "link", slug, description: "For developers.\n\nIndexes and plans.", learners: 0 });
  });

  it("keeps the slug, and saves incomplete info on a private course", async () => {
    await setDisplayName(db, USER, "Ann");
    const { course } = await published();
    const { slug } = await share(course.id);
    expect(await share(course.id, { visibility: "private", summary: "" })).toEqual({ slug });
    expect(await share(course.id, { visibility: "public" })).toEqual({ slug });
    const other = await createCourse(db, USER, "Second");
    await publishDrafts(db, USER, await seen([await save(other.id)]));
    expect(await share(other.id, { name: "Second" })).not.toEqual({ slug });
  });

  it.each<[keyof CourseSettings, string]>([
    ["name", ""],
    ["name", "x".repeat(81)],
    ["name", "a\nb"],
    ["summary", "x".repeat(161)],
    ["summary", "two\nlines"],
    ["summary", "abc\u202Edef"],
    ["language", "x".repeat(41)],
    ["language", "Eng\u200Blish"],
    ["description", "x".repeat(2001)],
    ["description", "bell\u0007"],
    ["description", "a\u2066b"],
    ["description", "{漢字|かんじ|kanji}"],
  ])("refuses %s %j", async (field, value) => {
    const course = await createCourse(db, USER, "Databases");
    await expect(share(course.id, { visibility: "private", [field]: value })).rejects.toEqual(status(400));
  });

  it("is the author's only, and names stay unique among their courses", async () => {
    const a = await createCourse(db, USER, "A");
    await createCourse(db, USER, "B");
    await expect(updateCourseSettings(db, OTHER, a.id, settings({ visibility: "private" }))).rejects.toEqual(status(404));
    await expect(share("be", { visibility: "private" })).rejects.toEqual(status(404));
    await expect(share(a.id, { name: "B", visibility: "private" })).rejects.toEqual(status(400));
    await expect(updateCourseInfo(db, USER, a.id, { name: "B", summary: "", description: "", language: "" })).rejects.toEqual(status(400));
  });

  it("removing a course with members keeps their version and hides it from the author", async () => {
    await setDisplayName(db, USER, "Ann");
    const { course, id } = await published();
    await share(course.id, { visibility: "public" });
    await join(course.id);
    expect((await mine()).learners).toBe(1);
    await save(course.id, { title: "Unpublished" }, id);
    await removeCourse(db, USER, course.id, LATER);

    expect((await getAuthoring(db, USER)).courses).toEqual([]);
    expect(await all("SELECT retired, visibility, removed_at FROM domains WHERE id = ?", course.id)).toEqual([
      { retired: 0, visibility: "private", removed_at: LATER.toISOString() },
    ]);
    expect(await all("SELECT DISTINCT retired FROM topics WHERE domain_id = ? UNION SELECT DISTINCT retired FROM cards WHERE topic_id = ?", course.id, id)).toEqual([{ retired: 0 }]);
    expect(await all("SELECT * FROM lesson_drafts")).toEqual([]);
    await expect(getAuthoredLesson(db, USER, id)).rejects.toEqual(status(404));
    await expect(removeLesson(db, USER, id)).rejects.toEqual(status(404));
    await expect(removeCourse(db, USER, course.id, LATER)).rejects.toEqual(status(404));
    await expect(saveDraft(db, USER, { courseId: course.id, lessonId: id, lesson: lesson() }, LATER)).rejects.toEqual(status(404));
    await expect(share(course.id)).rejects.toEqual(status(404));
    // Its lessons can no longer be linked to from another course.
    const next = await createCourse(db, USER, "Next");
    expect(await problemsOf(next.id, lesson({ body: `See [[${id}]].` }))).toContain(id);
  });

  it("removing a course nobody else joined retires it", async () => {
    const { course, id } = await published();
    await join(course.id, USER);
    await removeCourse(db, USER, course.id, LATER);
    expect(await all("SELECT retired FROM domains WHERE id = ?", course.id)).toEqual([{ retired: 1 }]);
    expect(await all("SELECT retired FROM topics WHERE id = ?", id)).toEqual([{ retired: 1 }]);
    expect(await all("SELECT DISTINCT retired FROM cards WHERE topic_id = ?", id)).toEqual([{ retired: 1 }]);
  });

  it("a taken-down course is out of the author's hands", async () => {
    await setDisplayName(db, USER, "Ann");
    const { course, id } = await published();
    await share(course.id);
    await save(course.id, { title: "Newer" }, id);
    const versions = await seen([id]);
    await study(id);
    await p("UPDATE card_state SET fsrs_json = '{\"lapses\":2}'").run();
    await takeDown(course.id);

    expect((await getAuthoring(db, USER)).courses).toEqual([]);
    expect(await getWeakCards(db, USER, 10)).toEqual([]);
    await expect(getAuthoredLesson(db, USER, id)).rejects.toEqual(status(404));
    await expect(saveDraft(db, USER, { courseId: course.id, lesson: lesson() }, LATER)).rejects.toEqual(status(404));
    await expect(publishDrafts(db, USER, versions)).rejects.toEqual(status(404));
    await expect(discardDraft(db, USER, id)).rejects.toEqual(status(404));
    await expect(removeLesson(db, USER, id)).rejects.toEqual(status(404));
    await expect(removeCourse(db, USER, course.id, LATER)).rejects.toEqual(status(404));
    await expect(share(course.id)).rejects.toThrow(/taken down/);
    await expect(share(course.id, { visibility: "private" })).rejects.toEqual(status(400));
    await expect(updateCourseInfo(db, USER, course.id, { summary: "", description: "", language: "" })).rejects.toEqual(status(404));
    expect(await all("SELECT COUNT(*) AS n FROM lesson_drafts")).toEqual([{ n: 1 }]);
    // Its name is free again, and a new course does not come back as the hidden one.
    expect((await createCourse(db, USER, "Databases")).id).not.toBe(course.id);
  });

  it("quotas do not count removed courses that live on for members", async () => {
    const { course } = await published();
    await join(course.id);
    await removeCourse(db, USER, course.id, LATER);
    const next = await createCourse(db, USER, "Next");
    await db.batch(
      Array.from({ length: AUTHORING_LIMITS.lessons - 1 }, (_, i) =>
        p("INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json, author_id) VALUES (?, ?, 't', 1, 'b', '[]', '[]', ?)", `u1-l-q${i}`, next.id, USER),
      ),
    );
    // 299 lessons count, so one more fits: the removed course's lesson does not take a place.
    await save(next.id);
    expect(await saveDraft(db, USER, { courseId: next.id, lesson: lesson() }, NOW)).toMatchObject({ ok: false });
  });
});

describe("weak cards", () => {
  it("lists only own live cards with lapses, worst first", async () => {
    const { id } = await published();
    const state = (uid: number, cardId: string, lapses: number, suspended = 0) =>
      p(
        "INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, suspended) VALUES (?, ?, ?, 'x', ?)",
        uid,
        cardId,
        JSON.stringify({ lapses }),
        suspended,
      );
    await db.batch([state(USER, `${id}-c01`, 1), state(USER, `${id}-c02`, 6, 1), state(USER, "seed-1-c01", 9), state(OTHER, `${id}-c01`, 9)]);
    expect(await getWeakCards(db, USER, 10)).toEqual([
      { lessonId: id, lessonTitle: "Indexes", ref: "c02", front: "front c02", back: "back c02", lapses: 6, suspended: true },
      { lessonId: id, lessonTitle: "Indexes", ref: "c01", front: "front c01", back: "back c01", lapses: 1, suspended: false },
    ]);
    expect(await getWeakCards(db, USER, 1)).toHaveLength(1);
    expect(await getWeakCards(db, OTHER, 10)).toEqual([]);
  });
});

describe("routes", () => {
  const call = (path: string, method = "GET", body?: unknown) =>
    app.request(
      `/api${path}`,
      // Origin: what a same-origin browser sends; csrf() refuses a bodyless DELETE without it.
      {
        method,
        headers: { Origin: "http://localhost", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      { ...env, DEV_BYPASS_AUTH: "1" },
    );

  it("serves the overview and lessons, publishes with 200 or 422, and deletes", async () => {
    // The bypass user is whoever /api/me says it is.
    const { userId } = (await (await call("/me")).json()) as { userId: number };
    const course = await createCourse(db, userId, "Databases");
    const a = await save(course.id, {}, undefined, userId);
    const b = await save(course.id, { body: `After [[${a}]].` }, undefined, userId);

    expect(((await (await call("/authoring")).json()) as { courses: unknown[] }).courses).toHaveLength(1);
    expect((await call(`/authoring/lessons/${a}`)).status).toBe(200);
    const refused = await call("/authoring/publish", "POST", { lessons: await seen([b]) });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ ok: false, problems: [{ lessonId: b }] });
    expect((await call("/authoring/publish", "POST", { lessons: await seen([]) })).status).toBe(400);
    const done = await call("/authoring/publish", "POST", { lessons: await seen([a, b]) });
    expect([done.status, await done.json()]).toEqual([200, { ok: true, published: [a, b] }]);

    expect((await call(`/authoring/drafts/${a}`, "DELETE")).status).toBe(404);
    expect(await (await call(`/authoring/lessons/${a}`, "DELETE")).json()).toEqual({ ok: true });
    expect(await (await call(`/authoring/courses/${course.id}`, "DELETE")).json()).toEqual({ ok: true });
    expect((await call(`/authoring/lessons/${b}`)).status).toBe(404);
  });
});
