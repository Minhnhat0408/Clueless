// PUT /api/topics/:id/reanswer: the pre-questions answered again after reading. Optional, editable, never
// touches the first answers, only for a started lesson.
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { ContentBundle } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import type { TopicDetail } from "../../src/core/types";
import app from "../../src/worker/index";
import { joinSeedCourses } from "./join";

const BUNDLE: ContentBundle = {
  tracks: [{ id: "tech", name: "Tech", order: 0 }],
  domains: [{ id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 }],
  topics: [
    { id: "ta", domain: "be", title: "A", order: 1, sources: [], preQuestions: ["Q1?", "Q2?"], lessonMd: "# A", links: [] },
  ],
  cards: [],
  questions: [],
};

const call = (path: string, method: string, body?: unknown, email = "a@x") =>
  app.request(
    path,
    { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) },
    { ...env, DEV_BYPASS_AUTH: "1", DEV_USER_EMAIL: email },
  );
const reanswer = (answers: unknown, email?: string) => call("/api/topics/ta/reanswer", "PUT", { answers }, email);

beforeEach(async () => {
  await env.DB.exec("DELETE FROM user_domains; DELETE FROM topic_progress; DELETE FROM users; DELETE FROM topics; DELETE FROM domains; DELETE FROM tracks");
  await env.DB.batch(toSeedSql(BUNDLE, 1).map((s) => env.DB.prepare(s)));
  await joinSeedCourses("a@x", "b@x");
});

describe("PUT /api/topics/:id/reanswer", () => {
  it("is refused before the lesson is started", async () => {
    const res = await reanswer(["x", "y"]);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "lesson not started" });
  });

  it("saves, then overwrites, the second answers and keeps the first ones", async () => {
    expect((await call("/api/topics/ta/start", "POST", { preAnswers: ["guess 1", "guess 2"] })).status).toBe(200);

    const first = (await (await reanswer(["  real 1 ", ""])).json()) as TopicDetail;
    expect(first.progress?.preAnswers).toEqual(["guess 1", "guess 2"]);
    expect(first.progress?.postAnswers).toEqual(["real 1", ""]);

    await reanswer(["real 1", "real 2"]);
    const detail = (await (await call("/api/topics/ta", "GET")).json()) as TopicDetail;
    expect(detail.progress?.preAnswers).toEqual(["guess 1", "guess 2"]);
    expect(detail.progress?.postAnswers).toEqual(["real 1", "real 2"]);
  });

  it("rejects all-blank answers, a wrong count and control characters", async () => {
    await call("/api/topics/ta/start", "POST", { preAnswers: ["g1", "g2"] });
    expect((await reanswer([" ", ""])).status).toBe(400);
    expect((await reanswer(["only one"])).status).toBe(400);
    expect((await reanswer(["nul\0", "x"])).status).toBe(400);
  });

  it("is per user: another user's started lesson does not count", async () => {
    await call("/api/topics/ta/start", "POST", { preAnswers: ["g1", "g2"] });
    expect((await reanswer(["x", "y"], "b@x")).status).toBe(400);
    expect((await reanswer(["x", "y"], "a@x")).status).toBe(200);
  });

  it("404s for an unknown topic", async () => {
    expect((await call("/api/topics/nope/reanswer", "PUT", { answers: ["x"] })).status).toBe(404);
  });
});
