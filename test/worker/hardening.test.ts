// Cross-cutting API hardening: CSRF origin check (F9) and control characters in user text (F16).
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { ContentBundle } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import app from "../../src/worker/index";
import { joinSeedCourses } from "./join";

const BUNDLE: ContentBundle = {
  tracks: [{ id: "tech", name: "Tech", order: 0 }],
  domains: [{ id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 }],
  topics: [
    {
      id: "ta",
      domain: "be",
      title: "T",
      order: 1,
      sources: [],
      preQuestions: ["Why?"],
      lessonMd: "# L",
      links: [],
    },
  ],
  cards: [{ id: "ta-c01", topic: "ta", kind: "qa", front: "f", back: "b" }],
  questions: [{ id: "ta-f1", topic: "ta", kind: "free", prompt: "p", modelAnswer: "m", rubric: ["r"] }],
};

const devEnv = () => ({ ...env, DEV_BYPASS_AUTH: "1", DEV_USER_EMAIL: "a@x" });
const req = (path: string, init: RequestInit = {}) => app.request(path, init, devEnv());
const json = (method: string, path: string, body: unknown, headers: Record<string, string> = {}) =>
  req(path, { method, headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

async function busyRows(): Promise<number> {
  return (await env.DB.prepare("SELECT COUNT(*) AS n FROM day_flags").first<{ n: number }>())!.n;
}

beforeEach(async () => {
  const tables = ["tracks", "domains", "topics", "cards", "questions", "users", "topic_progress", "card_flags", "day_flags", "settings", "test_attempts", "user_domains"];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.batch(toSeedSql(BUNDLE, 1).map((s) => env.DB.prepare(s)));
  await joinSeedCourses("a@x");
});

describe("CSRF (origin check on state-changing /api requests)", () => {
  it("rejects a cross-origin form-style POST with 403 JSON and changes nothing", async () => {
    const res = await req("/api/today/busy", { method: "POST", headers: { Origin: "https://evil.example" } });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden" });
    expect(await busyRows()).toBe(0);
  });

  it("rejects a cross-origin text/plain body (a form can send JSON-looking text without preflight)", async () => {
    const res = await req("/api/settings", {
      method: "PUT",
      headers: { Origin: "https://evil.example", "content-type": "text/plain" },
      body: JSON.stringify({ testSize: 0 }),
    });
    expect(res.status).toBe(403);
    expect(await (await req("/api/settings")).json()).toMatchObject({ testSize: 8 });
  });

  it("rejects a cross-site Sec-Fetch-Site without a same-origin Origin", async () => {
    const res = await req("/api/today/busy", { method: "POST", headers: { "Sec-Fetch-Site": "cross-site" } });
    expect(res.status).toBe(403);
  });

  it("allows same-origin requests (Origin or Sec-Fetch-Site), as the web app sends them", async () => {
    const byOrigin = await req("/api/today/busy", { method: "POST", headers: { Origin: "http://localhost" } });
    expect(byOrigin.status).toBe(200);
    const bySite = await req("/api/today/busy", { method: "POST", headers: { "Sec-Fetch-Site": "same-origin" } });
    expect(bySite.status).toBe(200);
    expect(await busyRows()).toBe(1);
  });

  it("leaves GET alone", async () => {
    expect((await req("/api/today", { headers: { Origin: "https://evil.example" } })).status).toBe(200);
  });
});

describe("control characters in user text → 400", () => {
  const C0 = ["\0", "\u0001", "\u001b", "\u001f", "\u000b"];

  it("flag reason", async () => {
    for (const c of C0) {
      const res = await json("POST", "/api/cards/ta-c01/flag", { reason: `bad${c}reason` });
      expect(res.status, JSON.stringify(c)).toBe(400);
    }
    expect((await json("POST", "/api/cards/ta-c01/flag", { reason: "line1\nline2\ttab\r\n" })).status).toBe(200);
    expect((await env.DB.prepare("SELECT COUNT(*) AS n FROM card_flags").first<{ n: number }>())!.n).toBe(1);
  });

  it("lesson pre-answers", async () => {
    expect((await json("POST", "/api/topics/ta/start", { preAnswers: ["nul\0"] })).status).toBe(400);
    expect((await json("POST", "/api/topics/ta/start", { preAnswers: ["đoán:\n- index\ttừng dòng"] })).status).toBe(200);
  });

  it("test answers and grading notes", async () => {
    const answer = { clientAttemptId: "attempt-000001", questionId: "ta-f1", userAnswer: "x\u0000y" };
    expect((await json("POST", "/api/test/answer", answer)).status).toBe(400);
    const grade = { attemptId: 1, score: 2, grader: "self", note: "esc\u001b[31m" };
    expect((await json("POST", "/api/test/grade", grade)).status).toBe(400);
  });
});
