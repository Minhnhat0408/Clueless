// The /mcp endpoint, driven with real JSON-RPC over HTTP against the Worker: both protocol eras, auth, every tool,
// user isolation and what it must never expose.
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkLesson } from "../../src/content/lesson-check";
import { toSeedSql } from "../../src/content/sql";
import { AUTHORING_LIMITS, type LessonPayload } from "../../src/core/authoring";
import app from "../../src/worker/index";
import { AUTHORING_GUIDE, GUIDE_EXAMPLE } from "../../src/worker/mcp/guide";
import { publishDrafts } from "../../src/worker/services/authoring";

const TOOLS = ["create_course", "get_authoring_guide", "get_lesson", "list_courses", "list_weak_cards", "save_lesson_draft", "update_course_info"];
const MODERN = "2026-07-28";

const bypass = (email: string): typeof env => ({ ...env, DEV_BYPASS_AUTH: "1", DEV_USER_EMAIL: email });
const ALICE = bypass("alice@x");
const BOB = bypass("bob@x");
const REAL_AUTH = { ...env, DEV_BYPASS_AUTH: "", ACCESS_AUD: "aud", ACCESS_TEAM: "team" };

const post = (body: unknown, { env: e = ALICE, headers = {} as Record<string, string> } = {}) =>
  app.request(
    "/mcp",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    },
    e,
  );

type Rpc = { result?: any; error?: { code: number; message: string } };

/** A 2025-era request (no per-request envelope), as sent after `initialize`. */
async function rpc(method: string, params: object = {}, e: typeof env = ALICE): Promise<Rpc> {
  const res = await post({ jsonrpc: "2.0", id: 1, method, params }, { env: e, headers: { "MCP-Protocol-Version": "2025-11-25" } });
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toMatch(/^application\/json/);
  return res.json();
}

/** A 2026-07-28 request: the envelope in `_meta` plus the mirrored headers. */
async function modern(method: string, params: Record<string, unknown> = {}, e = ALICE): Promise<Rpc> {
  const name: Record<string, string> = typeof params.name === "string" ? { "Mcp-Name": params.name } : {};
  const res = await post(
    {
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": MODERN,
          "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    },
    { env: e, headers: { "MCP-Protocol-Version": MODERN, "Mcp-Method": method, ...name } },
  );
  expect(res.headers.get("content-type")).toMatch(/^application\/json/);
  return res.json();
}

async function call(name: string, args: object = {}, e: typeof env = ALICE): Promise<{ text: string; isError: boolean }> {
  const { result, error } = await rpc("tools/call", { name, arguments: args }, e);
  expect(error).toBeUndefined();
  return { text: result.content[0].text, isError: result.isError === true };
}

async function ok<T = any>(name: string, args: object = {}, e = ALICE): Promise<T> {
  const r = await call(name, args, e);
  expect(r, r.text).toMatchObject({ isError: false });
  return JSON.parse(r.text) as T;
}

const lesson = (patch: Partial<LessonPayload> = {}): LessonPayload => ({ ...GUIDE_EXAMPLE, ...patch });

async function save(courseId: string, args: object = {}, e = ALICE): Promise<string> {
  const r = await call("save_lesson_draft", { courseId, lesson: lesson(), ...args }, e);
  expect(r, r.text).toMatchObject({ isError: false });
  return /lessonId: (\S+)/.exec(r.text)![1]!;
}

const userId = async (email: string) =>
  (await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: number }>())!.id;

beforeEach(async () => {
  const tables = ["tracks", "domains", "topics", "cards", "questions", "users", "card_state", "lesson_drafts", "user_domains"];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.batch(
    toSeedSql(
      {
        tracks: [
          { id: "tech", name: "Tech", order: 0 },
          { id: "mine", name: "My courses", order: 1 },
        ],
        domains: [{ id: "secret", track: "tech", name: "Seed secret", order: 1, lessonsPerDay: 1, ownerOnly: true }],
        topics: [
          { id: "seed-1", domain: "secret", title: "Seed title", order: 1, sources: [], preQuestions: ["?"], lessonMd: "Seed body", links: [] },
        ],
        cards: [{ id: "seed-1-c01", topic: "seed-1", kind: "qa", front: "Seed front", back: "Seed back" }],
        questions: [],
      },
      1,
    ).map((s) => env.DB.prepare(s)),
  );
});

describe("protocol", () => {
  it("initialize answers in JSON with instructions", async () => {
    const { result } = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    });
    expect(result.protocolVersion).toBe("2025-11-25");
    expect(result.serverInfo.name).toBe("clueless");
    expect(result.instructions).toMatch(/get_authoring_guide/);
    expect(result.instructions).toMatch(/lesson list/);
  });

  it("accepts the initialized notification", async () => {
    const res = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(res.status).toBe(202);
  });

  it("lists exactly these tools: nothing publishes, deletes, shares or joins", async () => {
    for (const { result } of [await rpc("tools/list"), await modern("tools/list")]) {
      expect(result.tools.map((t: { name: string }) => t.name).sort()).toEqual(TOOLS);
      for (const t of result.tools) expect(typeof t.annotations.readOnlyHint).toBe("boolean");
      const saveTool = result.tools.find((t: { name: string }) => t.name === "save_lesson_draft");
      expect(saveTool.inputSchema.properties.lesson.properties.cards.items.required).toContain("ref");
    }
  });

  it("serves 2026-07-28 clients: discover and a tool call", async () => {
    const discover = await modern("server/discover");
    expect(discover.result.supportedVersions).toContain(MODERN);
    const created = await modern("tools/call", { name: "create_course", arguments: { name: "Chess" } });
    expect(JSON.parse(created.result.content[0].text).name).toBe("Chess");
  });

  it("opens no subscription stream", async () => {
    const res = await modern("subscriptions/listen", { notifications: { toolsListChanged: true } });
    expect(res.error).toBeDefined();
  });
});

describe("auth and limits", () => {
  const list = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };

  it("refuses a caller without an Access token, whatever the method or size", async () => {
    expect((await post(list, { env: REAL_AUTH })).status).toBe(401);
    expect((await post(list, { env: REAL_AUTH, headers: { "Cf-Access-Jwt-Assertion": "nope" } })).status).toBe(401);
    expect((await post("x".repeat(300_000), { env: REAL_AUTH })).status).toBe(401);
    for (const method of ["GET", "DELETE"]) expect((await app.request("/mcp", { method }, REAL_AUTH)).status).toBe(401);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first<{ n: number }>())!.n).toBe(0);
  });

  it("answers GET and DELETE with 405", async () => {
    for (const method of ["GET", "DELETE"]) {
      const res = await app.request("/mcp", { method }, ALICE);
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
    }
  });

  it("refuses a foreign Origin and a form-style post", async () => {
    expect((await post(list, { headers: { Origin: "https://evil.example" } })).status).toBe(403);
    expect((await post(list, { headers: { "Content-Type": "text/plain" } })).status).toBe(403);
    expect((await post(list, { headers: { Origin: "http://localhost" } })).status).toBe(200);
  });

  it("refuses a body over 256 KB before parsing it", async () => {
    // Not JSON: a 413 and not a parse error shows the size was checked first.
    expect((await post("x".repeat(256 * 1024 + 1))).status).toBe(413);
    expect((await post("x".repeat(100))).status).toBe(400);
    expect((await post("x".repeat(300_000), { headers: { "Content-Length": "10" } })).status).toBe(413);
  });
});

describe("tools", () => {
  it("get_authoring_guide returns the guide", async () => {
    const r = await call("get_authoring_guide");
    expect(r).toEqual({ text: AUTHORING_GUIDE, isError: false });
  });

  it("create_course, save_lesson_draft, list_courses, get_lesson and an edit", async () => {
    const course = await ok("create_course", { name: "Databases" });
    const id = await save(course.id);
    expect(id).toMatch(/^u\d+-l-/);

    const { courses } = await ok("list_courses");
    expect(courses).toEqual([
      expect.objectContaining({
        id: course.id,
        lessons: [expect.objectContaining({ id, state: "draft", cards: 2, questions: 2 })],
      }),
    ]);

    await save(course.id, { lessonId: id, lesson: lesson({ title: "New title" }) });
    const detail = await ok("get_lesson", { lessonId: id });
    expect(detail.lesson.title).toBe("New title");
    expect(detail.lesson.cards.map((c: { ref: string }) => c.ref)).toEqual(["c01", "c02"]);
  });

  it("a saved draft tells the AI that the user publishes", async () => {
    const course = await ok("create_course", { name: "Databases" });
    const r = await call("save_lesson_draft", { courseId: course.id, lesson: lesson() });
    expect(r.text).toContain("Settings > Your courses");
    expect(r.text).toContain("Publish");
  });

  it("content problems come back all at once as a tool error", async () => {
    const course = await ok("create_course", { name: "Databases" });
    const r = await call("save_lesson_draft", {
      courseId: course.id,
      lesson: { ...lesson({ title: "", preQuestions: [] }), surprise: 1 },
    });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/title/);
    expect(r.text).toMatch(/preQuestions/);
    expect(r.text).toMatch(/surprise/);
  });

  it("refuses a misspelled argument instead of creating a second lesson", async () => {
    const course = await ok("create_course", { name: "Databases" });
    const id = await save(course.id);
    const r = await call("save_lesson_draft", { courseId: course.id, lesson_id: id, lesson: lesson() });
    expect(r.isError).toBe(true);
    expect(r.text).toContain("lesson_id");
    expect((await ok("list_courses")).courses[0].lessons).toHaveLength(1);
  });

  it("list_weak_cards returns the caller's most forgotten cards", async () => {
    const course = await ok("create_course", { name: "Databases" });
    const id = await save(course.id);
    const uid = await userId("alice@x");
    const { draftUpdatedAt } = await ok("get_lesson", { lessonId: id });
    expect(await publishDrafts(env.DB, uid, [{ id, version: draftUpdatedAt }])).toMatchObject({ ok: true });
    await env.DB.prepare(
      "INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day) VALUES (?, ?, ?, '2000-01-01T00:00:00.000Z', '2000-01-01')",
    )
      .bind(uid, `${id}-c02`, JSON.stringify({ lapses: 3 }))
      .run();
    expect(await ok("list_weak_cards", { limit: 5 })).toEqual([expect.objectContaining({ lessonId: id, ref: "c02", lapses: 3 })]);
    expect(await ok("list_weak_cards", {}, BOB)).toEqual([]);
  });

  it("update_course_info describes a private course, and only a private one of the caller", async () => {
    const course = await ok("create_course", { name: "Databases" });
    const info = { courseId: course.id, summary: "Know why a query is slow", description: "For developers.", language: "English" };
    expect((await call("update_course_info", info)).isError).toBe(false);
    expect((await ok("list_courses")).courses[0]).toMatchObject({ name: "Databases", summary: info.summary, visibility: "private" });
    expect((await call("update_course_info", { ...info, name: "SQL" })).isError).toBe(false);
    expect((await ok("list_courses")).courses[0].name).toBe("SQL");
    expect(await call("update_course_info", info, BOB)).toEqual({ text: "course not found", isError: true });
    expect((await call("update_course_info", { ...info, courseId: "secret" })).text).toBe("course not found");
    expect((await call("update_course_info", { ...info, visibility: "public" })).isError).toBe(true);
    expect((await call("update_course_info", { ...info, description: "bad\u202E" })).isError).toBe(true);

    for (const visibility of ["link", "public"]) {
      await env.DB.prepare("UPDATE domains SET visibility = ? WHERE id = ?").bind(visibility, course.id).run();
      const shared = await call("update_course_info", { ...info, summary: "changed" });
      expect(shared.isError).toBe(true);
      expect(shared.text).toMatch(/shared.*in the app/);
    }
    expect((await ok("list_courses")).courses[0]).toMatchObject({ summary: info.summary, visibility: "public" });
  });

  it("a joined course stays out of every tool", async () => {
    const course = await ok("create_course", { name: "Alice course" });
    const id = await save(course.id);
    const alice = await userId("alice@x");
    const { draftUpdatedAt } = await ok("get_lesson", { lessonId: id });
    await publishDrafts(env.DB, alice, [{ id, version: draftUpdatedAt }]);
    await ok("list_courses", {}, BOB);
    const bob = await userId("bob@x");
    await env.DB.batch([
      env.DB.prepare("UPDATE domains SET visibility = 'public' WHERE id = ?").bind(course.id),
      env.DB.prepare("INSERT OR REPLACE INTO user_domains (user_id, domain_id, joined) VALUES (?, ?, 1)").bind(bob, course.id),
      env.DB.prepare(
        "INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day) VALUES (?, ?, '{\"lapses\":3}', '2000-01-01T00:00:00.000Z', '2000-01-01')",
      ).bind(bob, `${id}-c02`),
    ]);
    expect(await ok("list_courses", {}, BOB)).toEqual({ courses: [] });
    expect(await ok("list_weak_cards", {}, BOB)).toEqual([]);
    expect((await call("get_lesson", { lessonId: id }, BOB)).text).toBe("lesson not found");
    expect((await call("save_lesson_draft", { courseId: course.id, lesson: lesson() }, BOB)).isError).toBe(true);
    const info = { courseId: course.id, summary: "s", description: "d", language: "l" };
    expect((await call("update_course_info", info, BOB)).text).toBe("course not found");
    const own = await ok("create_course", { name: "Bob" }, BOB);
    expect((await call("save_lesson_draft", { courseId: own.id, lesson: lesson({ body: `[[${id}]]` }) }, BOB)).isError).toBe(true);
  });

  it("another user sees and changes nothing", async () => {
    const course = await ok("create_course", { name: "Private" });
    const id = await save(course.id);
    expect(await ok("list_courses", {}, BOB)).toEqual({ courses: [] });
    expect(await call("get_lesson", { lessonId: id }, BOB)).toEqual({ text: "lesson not found", isError: true });
    expect((await call("save_lesson_draft", { courseId: course.id, lesson: lesson() }, BOB)).isError).toBe(true);
    const own = await ok("create_course", { name: "Bob" }, BOB);
    const stolen = await call("save_lesson_draft", { courseId: own.id, lessonId: id, lesson: lesson({ title: "Hijack" }) }, BOB);
    expect(stolen).toEqual({ text: "lesson not found", isError: true });
    expect((await ok("get_lesson", { lessonId: id })).lesson.title).toBe(GUIDE_EXAMPLE.title);
  });

  it("seed content reads as not existing", async () => {
    expect(await call("get_lesson", { lessonId: "seed-1" })).toEqual({ text: "lesson not found", isError: true });
    expect((await call("get_lesson", { lessonId: "nope" })).text).toBe("lesson not found");
    expect((await call("save_lesson_draft", { courseId: "secret", lesson: lesson() })).isError).toBe(true);
    const course = await ok("create_course", { name: "Mine" });
    expect((await call("save_lesson_draft", { courseId: course.id, lessonId: "seed-1", lesson: lesson() })).isError).toBe(true);
    expect(JSON.stringify(await ok("list_courses"))).not.toMatch(/seed|secret/i);
  });

  it("an unexpected error is logged and never shown", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = {
      ...ALICE,
      DB: new Proxy(env.DB, {
        get(db, key) {
          if (key === "batch") return () => Promise.reject(new Error("SQLITE_ERROR: no such table: hidden_stuff"));
          const value = Reflect.get(db, key);
          return typeof value === "function" ? value.bind(db) : value;
        },
      }),
    };
    const r = await call("list_courses", {}, broken);
    expect(r.isError).toBe(true);
    expect(r.text).not.toMatch(/SQLITE|hidden_stuff/);
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});

describe("authoring guide", () => {
  it("has an example the validator accepts", () => {
    expect(checkLesson(GUIDE_EXAMPLE)).toMatchObject({ ok: true });
  });

  it("is generic and states the limits", () => {
    expect(AUTHORING_GUIDE).not.toMatch(/gmail|slack|anki|obsidian|roadmap\.sh|seed|content\/|src\/|\.claude|\.md\b|owner/i);
    expect(AUTHORING_GUIDE).toContain(`${AUTHORING_LIMITS.body} characters`);
    const words = AUTHORING_GUIDE.split("## Payload example")[0]!.split(/\s+/).length;
    expect(words).toBeGreaterThanOrEqual(900);
    expect(words).toBeLessThanOrEqual(1300);
  });
});
