// The course catalog: search, the course page, join, leave, reports and takedown (services/catalog.ts) and their routes.
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { ContentBundle } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import { AUTHORED_TRACK_ID, type LessonPayload } from "../../src/core/authoring";
import type { CourseSettings } from "../../src/core/catalog";
import app from "../../src/worker/index";
import { setDisplayName } from "../../src/worker/services/account";
import {
  createCourse,
  publishDrafts,
  removeCourse,
  removeLesson,
  saveDraft,
  updateCourseSettings,
} from "../../src/worker/services/authoring";
import {
  getCatalogCourse,
  getSeedCourses,
  joinCourse,
  leaveCourse,
  listReports,
  reportCourse,
  resolveReport,
  searchCatalog,
} from "../../src/worker/services/catalog";

const BUNDLE: ContentBundle = {
  tracks: [
    { id: "tech", name: "Tech", order: 0 },
    { id: AUTHORED_TRACK_ID, name: "Mine", order: 9 },
  ],
  domains: [
    { id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 },
    { id: "secret", track: "tech", name: "Secret seed", order: 2, lessonsPerDay: 1, ownerOnly: true },
  ],
  topics: [
    { id: "be-1", domain: "be", title: "HTTP caching", order: 1, sources: [], preQuestions: ["?"], lessonMd: "See [[be-2]].", links: [] },
    { id: "be-2", domain: "be", title: "Indexes", order: 2, sources: [], preQuestions: ["?"], lessonMd: "b", links: [] },
    { id: "s-1", domain: "secret", title: "Secret title", order: 1, sources: [], preQuestions: ["?"], lessonMd: "s", links: [] },
  ],
  cards: [],
  questions: [],
};

const NOW = new Date("2026-12-20T01:00:00.000Z");
const LATER = new Date("2026-12-21T01:00:00.000Z");
/** 1 = app owner, 2 = author, 3 = learner, 4 = stranger. */
const [OWNER, AUTHOR, MEMBER, STRANGER] = [1, 2, 3, 4];
const db = env.DB;
const p = (sql: string, ...binds: unknown[]) => db.prepare(sql).bind(...binds);
const all = async <T = Record<string, unknown>>(sql: string, ...binds: unknown[]) => (await p(sql, ...binds).all<T>()).results;
const status = (code: number) => expect.objectContaining({ status: code });

const lesson = (over: Partial<LessonPayload> = {}): LessonPayload => ({
  title: "First steps",
  sources: [],
  preQuestions: ["?"],
  body: "Body one.",
  cards: [{ ref: "c01", kind: "qa", front: "f", back: "b" }],
  questions: [{ ref: "q01", kind: "free", prompt: "p", modelAnswer: "m", rubric: ["r"] }],
  ...over,
});

async function add(courseId: string, over: Partial<LessonPayload> = {}, uid = AUTHOR) {
  const saved = await saveDraft(db, uid, { courseId, lesson: lesson(over) }, NOW);
  if (!saved.ok) throw new Error(saved.problems.join("; "));
  const row = await p("SELECT updated_at AS v FROM lesson_drafts WHERE topic_id = ?", saved.lessonId).first<{ v: string }>();
  expect(await publishDrafts(db, uid, [{ id: saved.lessonId, version: row!.v }])).toMatchObject({ ok: true });
  return saved.lessonId;
}

const settings = (over: Partial<CourseSettings> = {}): CourseSettings => ({
  name: "Chess openings",
  summary: "Play the first ten moves with a plan",
  description: "For beginners.",
  language: "English",
  visibility: "public",
  ...over,
});

/** A published course of AUTHOR, shared as asked. */
async function course(over: Partial<CourseSettings> = {}, first: Partial<LessonPayload> = {}) {
  const want = settings(over);
  const { id } = await createCourse(db, AUTHOR, want.name);
  const lessonId = await add(id, first);
  // A slug only exists once shared, so a private course under test is shared once and then closed.
  const shared = await updateCourseSettings(db, AUTHOR, id, { ...want, visibility: want.visibility === "private" ? "link" : want.visibility });
  if (want.visibility === "private") await updateCourseSettings(db, AUTHOR, id, want);
  return { id, lessonId, slug: shared.slug! };
}

const names = async (q: string, uid = STRANGER) => (await searchCatalog(db, uid, q)).courses.map((c) => c.name);

beforeEach(async () => {
  const tables = ["tracks", "domains", "topics", "cards", "questions", "lesson_drafts", "users", "topic_progress", "card_state",
    "user_domains", "course_reports"];
  await db.batch(tables.map((t) => db.prepare(`DELETE FROM ${t}`)));
  await db.batch(toSeedSql(BUNDLE, 1).map((s) => db.prepare(s)));
  await db.batch([
    ...[OWNER, AUTHOR, MEMBER, STRANGER].map((id) =>
      p("INSERT INTO users (id, email, created_at, is_owner) VALUES (?, ?, '2026-12-01T00:00:00.000Z', ?)", id, `u${id}@x.test`, id === OWNER ? 1 : 0),
    ),
    p("UPDATE domains SET visibility = 'public', share_slug = 'be', summary = 'Server side', description = 'd', language = 'English' WHERE id = 'be'"),
  ]);
  await setDisplayName(db, AUTHOR, "Ann Author");
});

describe("search", () => {
  it("lists public courses with counts, and nothing private, link-only or owner-only", async () => {
    await course();
    await course({ name: "Link only", visibility: "link" });
    await course({ name: "Hidden", visibility: "private" });
    const { courses } = await searchCatalog(db, STRANGER, "");
    expect(courses.map((c) => c.name).sort()).toEqual(["Backend", "Chess openings"]);
    expect(courses.find((c) => c.name === "Backend")).toEqual({
      slug: "be", name: "Backend", summary: "Server side", language: "English", author: "Clueless",
      lessons: 2, learners: 0, joined: false, mine: false,
    });
    expect(courses.find((c) => c.name === "Chess openings")).toMatchObject({ author: "Ann Author", lessons: 1, mine: false });
    expect((await searchCatalog(db, AUTHOR, "chess")).courses[0]).toMatchObject({ mine: true, joined: false });
  });

  it("counts learners without the author, seed courses included", async () => {
    const c = await course();
    await joinCourse(db, MEMBER, c.slug, NOW);
    await joinCourse(db, MEMBER, "be", NOW);
    await p("INSERT INTO user_domains (user_id, domain_id, joined) VALUES (?, ?, 1)", AUTHOR, c.id).run();
    const { courses } = await searchCatalog(db, MEMBER, "");
    expect(courses.map((x) => [x.name, x.learners, x.joined])).toEqual(
      expect.arrayContaining([["Backend", 1, true], ["Chess openings", 1, true]]),
    );
  });

  it("ignores case and accents and ranks name, then summary or author, then description or lesson titles", async () => {
    await course({ name: "Zed", description: "Học lập trình từ đầu" });
    await course({ name: "Yak", summary: "Lập trình căn bản" });
    await course({ name: "Đại cương LẬP TRÌNH".normalize("NFD") });
    await course({ name: "Xi" }, { title: "Lập trình hàm" });
    const found = await names("lap trinh");
    expect(found.slice(0, 2)).toEqual(["Đại cương LẬP TRÌNH".normalize("NFD"), "Yak"]);
    expect(found.slice(2).sort()).toEqual(["Xi", "Zed"]);
    expect((await names("LẬP TRÌNH")).length).toBe(4);
    expect(await names("dai cuong")).toHaveLength(1);
    expect(await names("ann auth")).toHaveLength(4);
    expect(await names("caching")).toEqual(["Backend"]);
    expect(await names("clueless")).toEqual(["Backend"]);
    expect(await names("nothing like this")).toEqual([]);
  });

  it("keeps Japanese voicing marks apart", async () => {
    await course({ name: "がくしゅう" });
    expect(await names("かくしゅう")).toEqual([]);
  });

  it("does not search lesson bodies or secret titles", async () => {
    await course({}, { body: "zebra" });
    expect(await names("zebra")).toEqual([]);
    expect(await names("secret title", OWNER)).toEqual([]);
  });

  it("leaves out courses with no written lesson, removed or taken down", async () => {
    const empty = await course({ name: "Empty" });
    await removeLesson(db, AUTHOR, empty.lessonId);
    const gone = await course({ name: "Gone" });
    await joinCourse(db, MEMBER, gone.slug, NOW);
    await removeCourse(db, AUTHOR, gone.id, LATER);
    const down = await course({ name: "Down" });
    await p("UPDATE domains SET taken_down_at = 'x' WHERE id = ?", down.id).run();
    const planned = await course({ name: "Planned" });
    await p("UPDATE topics SET planned = 1 WHERE domain_id = ?", planned.id).run();
    expect(await names("")).toEqual(["Backend"]);
  });

  it("returns at most 50 and refuses a query over 100 characters", async () => {
    const insert = [];
    for (let i = 0; i < 55; i++) {
      insert.push(
        p("INSERT INTO domains (id, track_id, name, order_index, author_id, visibility, share_slug) VALUES (?1, 'mine', ?1, ?2, 2, 'public', ?1)", `u2-d-${i}`, i),
        p("INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json, author_id) VALUES (?1, ?2, 't', 1, 'b', '[]', '[]', 2)", `u2-l-${i}`, `u2-d-${i}`),
      );
    }
    await db.batch(insert);
    expect(await names("")).toHaveLength(50);
    await expect(searchCatalog(db, STRANGER, "x".repeat(101))).rejects.toEqual(status(400));
  });
});

describe("course page", () => {
  it("shows info, outline and the first lesson, without ids of the author's lessons", async () => {
    const c = await course({}, { title: "First steps", section: "Basics" });
    const second = await add(c.id, { title: "Second" });
    const other = await course({ name: "Other", visibility: "private" }, { title: "Private lesson name" });
    await p(
      "UPDATE topics SET lesson_md = ? WHERE id = ?",
      `A [[${second}]] B [[${second}|next]] C [[${other.lessonId}]] D [[u2-l-zzz|gone]] \`[[${second}]]\``,
      c.lessonId,
    ).run();
    const detail = await getCatalogCourse(db, STRANGER, c.slug);
    expect(detail).toMatchObject({
      slug: c.slug, domainId: c.id, visibility: "public", description: "For beginners.", author: "Ann Author", lessons: 2,
      outline: [{ title: "First steps", section: "Basics", planned: false }, { title: "Second", section: null, planned: false }],
    });
    expect(detail.sample).toEqual({ title: "First steps", lessonMd: `A Second B next C another lesson D gone \`[[${second}]]\`` });
    expect(JSON.stringify(detail)).not.toContain("Private lesson name");
    expect(JSON.stringify(detail)).not.toContain("@");
  });

  it("shows planned lessons in the outline but never as the sample", async () => {
    const d = await getCatalogCourse(db, STRANGER, "be");
    expect(d.sample).toEqual({ title: "HTTP caching", lessonMd: "See Indexes." });
    await p("UPDATE topics SET planned = 1 WHERE id = 'be-1'").run();
    const after = await getCatalogCourse(db, STRANGER, "be");
    expect(after.outline[0]).toEqual({ title: "HTTP caching", section: null, planned: true });
    expect(after.sample!.title).toBe("Indexes");
  });

  it("serves a link course to anyone, a private one to its author and members only", async () => {
    const link = await course({ name: "Link", visibility: "link" });
    expect((await getCatalogCourse(db, STRANGER, link.slug)).visibility).toBe("link");
    await joinCourse(db, MEMBER, link.slug, NOW);
    await updateCourseSettings(db, AUTHOR, link.id, settings({ name: "Link", visibility: "private" }));
    expect(await getCatalogCourse(db, MEMBER, link.slug)).toMatchObject({ joined: true });
    expect(await getCatalogCourse(db, AUTHOR, link.slug)).toMatchObject({ mine: true });
    const hidden = await getCatalogCourse(db, STRANGER, link.slug).catch((e: Error) => e);
    const unknown = await getCatalogCourse(db, STRANGER, "nope").catch((e: Error) => e);
    expect(hidden).toEqual(status(404));
    expect((hidden as Error).message).toBe((unknown as Error).message);
    await expect(getCatalogCourse(db, OWNER, link.slug)).rejects.toEqual(status(404));
  });

  it("keeps an owner-only domain the app owner's, whatever its rows say", async () => {
    await p("UPDATE domains SET share_slug = 'secret', visibility = 'public' WHERE id = 'secret'").run();
    await p("INSERT INTO user_domains (user_id, domain_id, joined) VALUES (?, 'secret', 1)", MEMBER).run();
    await expect(getCatalogCourse(db, MEMBER, "secret")).rejects.toEqual(status(404));
    await expect(joinCourse(db, MEMBER, "secret", NOW)).rejects.toEqual(status(404));
    await expect(reportCourse(db, MEMBER, "secret", "r", NOW)).rejects.toEqual(status(404));
    expect(await names("secret", MEMBER)).toEqual([]);
    expect(await getCatalogCourse(db, OWNER, "secret")).toMatchObject({ name: "Secret seed" });
    expect(await joinCourse(db, OWNER, "secret", NOW)).toEqual({ domainId: "secret" });
    expect(await all("SELECT * FROM user_domains WHERE user_id = ?", OWNER)).toEqual([]);
  });
});

describe("join and leave", () => {
  const row = (uid: number, id: string) =>
    p("SELECT joined, enabled, lessons_per_day AS n, joined_at AS at FROM user_domains WHERE user_id = ? AND domain_id = ?", uid, id).first();

  it("joins once, switches on, keeps the prefs", async () => {
    const c = await course();
    expect(await joinCourse(db, MEMBER, c.slug, NOW)).toEqual({ domainId: c.id });
    await joinCourse(db, MEMBER, c.slug, LATER);
    expect(await row(MEMBER, c.id)).toEqual({ joined: 1, enabled: 1, n: null, at: NOW.toISOString() });
    await p("UPDATE user_domains SET enabled = 0, lessons_per_day = 3 WHERE user_id = ?", MEMBER).run();
    await leaveCourse(db, MEMBER, c.id);
    expect(await row(MEMBER, c.id)).toMatchObject({ joined: 0, n: 3 });
    await joinCourse(db, MEMBER, c.slug, LATER);
    expect(await row(MEMBER, c.id)).toEqual({ joined: 1, enabled: 1, n: 3, at: LATER.toISOString() });
  });

  it("is a no-op for the author", async () => {
    const c = await course({ visibility: "private" });
    expect(await joinCourse(db, AUTHOR, c.slug, NOW)).toEqual({ domainId: c.id });
    expect(await row(AUTHOR, c.id)).toBeNull();
    await expect(leaveCourse(db, AUTHOR, c.id)).rejects.toEqual(status(404));
  });

  it("refuses a private course, and rejoining one after leaving", async () => {
    const c = await course({ visibility: "link" });
    await joinCourse(db, MEMBER, c.slug, NOW);
    await updateCourseSettings(db, AUTHOR, c.id, settings({ visibility: "private" }));
    await expect(joinCourse(db, STRANGER, c.slug, NOW)).rejects.toEqual(status(404));
    expect(await row(STRANGER, c.id)).toBeNull();
    expect(await joinCourse(db, MEMBER, c.slug, LATER)).toEqual({ domainId: c.id });
    await leaveCourse(db, MEMBER, c.id);
    await expect(joinCourse(db, MEMBER, c.slug, LATER)).rejects.toEqual(status(404));
  });

  it("404 when not joined", async () => {
    await expect(leaveCourse(db, MEMBER, "be")).rejects.toEqual(status(404));
    await expect(leaveCourse(db, MEMBER, "nope")).rejects.toEqual(status(404));
  });

  it("lets a member leave a course its author removed, and nobody else join it", async () => {
    const c = await course();
    await joinCourse(db, MEMBER, c.slug, NOW);
    await removeCourse(db, AUTHOR, c.id, LATER);
    expect(await getCatalogCourse(db, MEMBER, c.slug)).toMatchObject({ joined: true, visibility: "private" });
    for (const uid of [AUTHOR, STRANGER, OWNER]) {
      await expect(getCatalogCourse(db, uid, c.slug)).rejects.toEqual(status(404));
      await expect(joinCourse(db, uid, c.slug, NOW)).rejects.toEqual(status(404));
    }
    await leaveCourse(db, MEMBER, c.id);
    await expect(getCatalogCourse(db, MEMBER, c.slug)).rejects.toEqual(status(404));
  });
});

describe("reports and takedown", () => {
  const open = () => all<{ user_id: number; reason: string }>("SELECT user_id, reason FROM course_reports WHERE resolved_at IS NULL ORDER BY id");

  it("keeps one open report per user and course, trimmed", async () => {
    const c = await course();
    await reportCourse(db, MEMBER, c.slug, "  spam ", NOW);
    await reportCourse(db, MEMBER, c.slug, "worse\nthan spam", LATER);
    await reportCourse(db, STRANGER, c.slug, "x", NOW);
    expect(await open()).toEqual([{ user_id: MEMBER, reason: "worse\nthan spam" }, { user_id: STRANGER, reason: "x" }]);
    for (const bad of ["", "   ", "x".repeat(501)]) {
      await expect(reportCourse(db, MEMBER, c.slug, bad, NOW)).rejects.toEqual(status(400));
    }
  });

  it("needs the course to be visible", async () => {
    const c = await course({ visibility: "private" });
    await expect(reportCourse(db, STRANGER, c.slug, "x", NOW)).rejects.toEqual(status(404));
    expect(await open()).toEqual([]);
  });

  it("is for the app owner only", async () => {
    const c = await course();
    await reportCourse(db, MEMBER, c.slug, "spam", NOW);
    await reportCourse(db, STRANGER, "be", "typo", LATER);
    for (const uid of [AUTHOR, MEMBER, STRANGER]) {
      await expect(listReports(db, uid)).rejects.toEqual(status(404));
      for (const action of ["dismiss", "takedown"] as const) {
        await expect(resolveReport(db, uid, 1, action, NOW)).rejects.toEqual(status(404));
      }
    }
    const { reports } = await listReports(db, OWNER);
    expect(reports).toEqual([
      { id: expect.any(Number), domainId: "be", slug: "be", courseName: "Backend", author: "Clueless", reason: "typo", createdAt: LATER.toISOString(), takenDown: false },
      { id: expect.any(Number), domainId: c.id, slug: c.slug, courseName: "Chess openings", author: "Ann Author", reason: "spam", createdAt: NOW.toISOString(), takenDown: false },
    ]);
    expect(JSON.stringify(reports)).not.toContain("@");
    // Seed courses cannot be taken down.
    await expect(resolveReport(db, OWNER, reports[0]!.id, "takedown", NOW)).rejects.toEqual(status(400));
    expect(await all("SELECT taken_down_at AS t FROM domains WHERE id = 'be'")).toEqual([{ t: null }]);
    await resolveReport(db, OWNER, reports[0]!.id, "dismiss", NOW);
    await expect(resolveReport(db, OWNER, reports[0]!.id, "dismiss", NOW)).rejects.toEqual(status(404));
    expect((await listReports(db, OWNER)).reports).toHaveLength(1);
  });

  it("takes a course down for everyone, removed ones too, and resolves all of its reports", async () => {
    const c = await course();
    await joinCourse(db, MEMBER, c.slug, NOW);
    await reportCourse(db, MEMBER, c.slug, "a", NOW);
    await reportCourse(db, STRANGER, c.slug, "b", NOW);
    await removeCourse(db, AUTHOR, c.id, LATER);
    const { reports } = await listReports(db, OWNER);
    await resolveReport(db, OWNER, reports[0]!.id, "takedown", LATER);
    expect((await listReports(db, OWNER)).reports).toEqual([]);
    for (const uid of [OWNER, AUTHOR, MEMBER, STRANGER]) {
      await expect(getCatalogCourse(db, uid, c.slug)).rejects.toEqual(status(404));
      await expect(joinCourse(db, uid, c.slug, NOW)).rejects.toEqual(status(404));
    }
    expect(await names("")).toEqual(["Backend"]);
  });
});

describe("routes", () => {
  const as = (uid: number) => ({ ...env, DEV_BYPASS_AUTH: "1", DEV_USER_EMAIL: `u${uid}@x.test`, ACCESS_AUD: "", ACCESS_TEAM: "" });
  const get = (uid: number, path: string) => app.request(path, {}, as(uid));
  const send = (uid: number, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.request(
      path,
      {
        method,
        headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), Origin: "http://localhost", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      as(uid),
    );

  it("share, find, join, report, moderate and leave, and no response to others has an email or a user id field", async () => {
    const c = await course({ visibility: "private" });
    const bodies: string[] = [];
    const read = async (res: Response, code = 200) => {
      expect(res.status).toBe(code);
      const text = await res.text();
      bodies.push(text);
      return JSON.parse(text);
    };
    expect(await read(await send(AUTHOR, "PUT", `/api/authoring/courses/${c.id}`, settings()))).toEqual({ ok: true, slug: c.slug });
    for (const uid of [STRANGER, MEMBER, OWNER]) {
      await read(await send(uid, "PUT", `/api/authoring/courses/${c.id}`, settings({ name: "Hijack" })), 404);
    }
    expect((await read(await get(MEMBER, "/api/catalog?q=chess"))).courses).toHaveLength(1);
    expect((await read(await get(MEMBER, `/api/catalog/${c.slug}`))).joined).toBe(false);
    expect(await read(await send(MEMBER, "POST", `/api/catalog/${c.slug}/join`))).toEqual({ domainId: c.id });
    for (const uid of [OWNER, AUTHOR, STRANGER]) await read(await get(uid, `/api/catalog/${c.slug}`));
    expect(await read(await send(MEMBER, "POST", `/api/catalog/${c.slug}/report`, { reason: "bad" }))).toEqual({ ok: true });
    for (const uid of [AUTHOR, MEMBER, STRANGER]) await read(await get(uid, "/api/reports"), 404);
    const { reports } = await read(await get(OWNER, "/api/reports"));
    await read(await send(STRANGER, "POST", `/api/reports/${reports[0].id}`, { action: "takedown" }), 404);
    await read(await send(OWNER, "POST", "/api/reports/abc", { action: "dismiss" }), 404);
    await read(await send(OWNER, "POST", `/api/reports/${reports[0].id}`, { action: "ban" }), 400);
    await read(await send(OWNER, "POST", `/api/reports/${reports[0].id}`, { action: "dismiss" }));
    expect(await read(await send(MEMBER, "POST", `/api/courses/${c.id}/leave`))).toEqual({ ok: true });
    await read(await send(STRANGER, "POST", `/api/courses/${c.id}/leave`), 404);
    for (const text of bodies) {
      expect(text).not.toContain("@x.test");
      expect(text).not.toMatch(/"(userId|authorId|author_id|user_id|email)"/);
    }
  });

  it("GET and PUT /api/me", async () => {
    expect(await (await get(MEMBER, "/api/me")).json()).toEqual({ userId: MEMBER, email: "u3@x.test", displayName: null, isOwner: false });
    expect(await (await get(OWNER, "/api/me")).json()).toMatchObject({ isOwner: true });
    const res = await send(MEMBER, "PUT", "/api/me", { displayName: "  Mem   Ber " });
    expect(await res.json()).toEqual({ userId: MEMBER, email: "u3@x.test", displayName: "Mem Ber", isOwner: false });
    expect((await send(MEMBER, "PUT", "/api/me", { displayName: "ann author" })).status).toBe(400);
    expect((await send(MEMBER, "PUT", "/api/me", { displayName: "x", isOwner: true })).status).toBe(400);
  });

  it("never joins, leaves, reports or publishes from another site", async () => {
    const c = await course();
    const forged: Record<string, string>[] = [
      { Origin: "https://evil.example" },
      { Origin: "https://evil.example", "Content-Type": "text/plain" },
      { Origin: "https://evil.example", "Content-Type": "application/x-www-form-urlencoded" },
      { Origin: "https://evil.example", "Sec-Fetch-Site": "cross-site" },
    ];
    for (const headers of forged) {
      for (const path of [`/api/catalog/${c.slug}/join`, `/api/catalog/${c.slug}/report`, `/api/courses/${c.id}/leave`, "/api/reports/1"]) {
        expect((await send(MEMBER, "POST", path, undefined, headers)).status, path).toBe(403);
      }
    }
    // Publishing and sharing as the author, with no content type: a form post to the Worker.
    for (const [method, path] of [["POST", "/api/authoring/publish"], ["PUT", `/api/authoring/courses/${c.id}`], ["PUT", "/api/me"]] as const) {
      const res = await send(AUTHOR, method, path, undefined, { Origin: "https://evil.example" });
      expect(res.status, path).toBe(403);
    }
    expect(await all("SELECT visibility FROM domains WHERE id = ?", c.id)).toEqual([{ visibility: "public" }]);
    expect(await all("SELECT * FROM user_domains WHERE user_id = ?", MEMBER)).toEqual([]);
    expect(await open()).toEqual([]);
  });

  const open = () => all("SELECT * FROM course_reports");
});

describe("display names", () => {
  it.each(["", "   ", "x".repeat(41), "a@b", "a＠b", "Clueless", " cLuElEsS ", "Ｃlueless", "two\nlines", "bi‮di", "zero​width", "{漢|かん|k}"])(
    "rejects %j",
    async (name) => {
      await expect(setDisplayName(db, MEMBER, name)).rejects.toEqual(status(400));
    },
  );

  it("is unique whatever the case, and its owner may rewrite it", async () => {
    await setDisplayName(db, MEMBER, "Đặng Ánh");
    await expect(setDisplayName(db, STRANGER, "đặng ánh".normalize("NFD"))).rejects.toEqual(status(400));
    await setDisplayName(db, MEMBER, "ĐẶNG ÁNH");
    await setDisplayName(db, STRANGER, "Dang Anh");
  });

  it("cannot be taken by two people at once", async () => {
    const results = await Promise.allSettled([setDisplayName(db, MEMBER, "Émile"), setDisplayName(db, STRANGER, "émile")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
});

describe("the app owner's own seed courses in Your courses", () => {
  it("lists them for the owner, owner-only ones too, without counting the owner as a learner", async () => {
    await p("UPDATE topics SET planned = 1 WHERE id = 'be-2'").run();
    await joinCourse(db, MEMBER, "be", NOW);
    const [{ n }] = (await all<{ n: number }>("SELECT COUNT(*) AS n FROM user_domains WHERE domain_id = 'be' AND joined = 1 AND user_id <> ?", OWNER)) as [{ n: number }];
    expect(n).toBeGreaterThan(0);
    expect(await getSeedCourses(db, OWNER)).toEqual([
      { id: "be", name: "Backend", visibility: "public", slug: "be", lessons: 1, planned: 1, learners: n },
      { id: "secret", name: "Secret seed", visibility: "private", slug: null, lessons: 1, planned: 0, learners: 0 },
    ]);
  });
  it("lists nothing for anyone else, a member included", async () => {
    await joinCourse(db, MEMBER, "be", NOW);
    expect(await getSeedCourses(db, MEMBER)).toEqual([]);
    expect(await getSeedCourses(db, STRANGER)).toEqual([]);
  });
});
