// GET/PUT /api/settings/domains: per-domain on/off and lessons per day, stored in user_domains.
import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { ContentBundle, Topic } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import type { DomainSetting } from "../../src/core/types";
import app from "../../src/worker/index";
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

const BUNDLE: ContentBundle = {
  tracks: [
    { id: "tech", name: "Tech", order: 0 },
    { id: "aws", name: "AWS", order: 1 },
  ],
  domains: [
    { id: "sd", track: "tech", name: "System Design", order: 2, lessonsPerDay: 2 },
    { id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 },
    { id: "saa", track: "aws", name: "SAA-C03", order: 1, lessonsPerDay: 3 },
  ],
  topics: [topicOf("sd1", "sd", 1), topicOf("be1", "be", 1), topicOf("saa1", "saa", 1)],
  cards: [],
  questions: [],
};

function call(path: string, init: RequestInit = {}, email = "a@x") {
  return app.request(path, init, { ...env, DEV_BYPASS_AUTH: "1", DEV_USER_EMAIL: email });
}
const put = (body: unknown, email?: string) =>
  call("/api/settings/domains", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, email);
const get = async (email?: string) => (await call("/api/settings/domains", {}, email)).json() as Promise<{ domains: DomainSetting[] }>;

beforeEach(async () => {
  await env.DB.exec(
    "DELETE FROM user_domains; DELETE FROM topic_progress; DELETE FROM card_state; DELETE FROM review_log; DELETE FROM users; DELETE FROM cards; DELETE FROM topics; DELETE FROM domains; DELETE FROM tracks; DELETE FROM questions",
  );
  await env.DB.batch(toSeedSql(BUNDLE, 1).map((s) => env.DB.prepare(s)));
  await joinSeedCourses("a@x", "b@x");
});

describe("GET /api/settings/domains", () => {
  it("lists live domains by track then domain, with content defaults", async () => {
    expect(await get()).toEqual({
      domains: [
        { id: "be", name: "Backend", trackId: "tech", trackName: "Tech", enabled: true, lessonsPerDay: 1, defaultLessonsPerDay: 1, canLeave: true, slug: null },
        { id: "sd", name: "System Design", trackId: "tech", trackName: "Tech", enabled: true, lessonsPerDay: 2, defaultLessonsPerDay: 2, canLeave: true, slug: null },
        { id: "saa", name: "SAA-C03", trackId: "aws", trackName: "AWS", enabled: true, lessonsPerDay: 3, defaultLessonsPerDay: 3, canLeave: true, slug: null },
      ],
    });
  });

  it("omits retired domains", async () => {
    await env.DB.prepare("UPDATE domains SET retired = 1 WHERE id = 'saa'").run();
    expect((await get()).domains.map((d) => d.id)).toEqual(["be", "sd"]);
  });
});

describe("PUT /api/settings/domains", () => {
  it("round-trips enabled and lessonsPerDay and returns the GET shape", async () => {
    const res = await put({ domains: [{ id: "sd", enabled: false, lessonsPerDay: 0 }, { id: "saa", enabled: true, lessonsPerDay: 5 }] });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { domains: DomainSetting[] };
    expect(body).toEqual(await get());
    const by = new Map(body.domains.map((d) => [d.id, d]));
    expect(by.get("sd")).toMatchObject({ enabled: false, lessonsPerDay: 0, defaultLessonsPerDay: 2 });
    expect(by.get("saa")).toMatchObject({ enabled: true, lessonsPerDay: 5, defaultLessonsPerDay: 3 });
    expect(by.get("be")).toMatchObject({ enabled: true, lessonsPerDay: 1 });
  });

  it("stores NULL when the number equals the domain default, so a later default change still reaches the user", async () => {
    await put({ domains: [{ id: "saa", enabled: true, lessonsPerDay: 3 }, { id: "be", enabled: false, lessonsPerDay: 1 }] });
    const rows = await env.DB.prepare("SELECT domain_id AS id, enabled, lessons_per_day AS n FROM user_domains WHERE user_id = (SELECT id FROM users WHERE email = 'a@x') ORDER BY domain_id").all<{ id: string; enabled: number; n: number | null }>();
    expect(rows.results).toEqual([
      { id: "be", enabled: 0, n: null },
      { id: "saa", enabled: 1, n: null },
      { id: "sd", enabled: 1, n: null }, // joined, never changed
    ]);
    await env.DB.prepare("UPDATE domains SET lessons_per_day = 4 WHERE id = 'saa'").run();
    const saa = (await get()).domains.find((d) => d.id === "saa");
    expect(saa).toMatchObject({ lessonsPerDay: 4, defaultLessonsPerDay: 4, enabled: true });
    // a real override is still stored
    await put({ domains: [{ id: "saa", enabled: true, lessonsPerDay: 2 }] });
    expect((await get()).domains.find((d) => d.id === "saa")).toMatchObject({ lessonsPerDay: 2, defaultLessonsPerDay: 4 });
    // changing back to the (new) default clears the override
    await put({ domains: [{ id: "saa", enabled: true, lessonsPerDay: 4 }] });
    const row = await env.DB.prepare("SELECT lessons_per_day AS n FROM user_domains WHERE domain_id = 'saa' AND user_id = (SELECT id FROM users WHERE email = 'a@x')").first<{ n: number | null }>();
    expect(row!.n).toBeNull();
  });

  it("a later PUT overwrites the row", async () => {
    await put({ domains: [{ id: "be", enabled: true, lessonsPerDay: 2 }] });
    const row = await env.DB.prepare("SELECT enabled, lessons_per_day AS n FROM user_domains WHERE domain_id = 'be' AND user_id = (SELECT id FROM users WHERE email = 'a@x')").first<{ enabled: number; n: number }>();
    expect(row).toEqual({ enabled: 1, n: 2 });
    await put({ domains: [{ id: "be", enabled: false, lessonsPerDay: 4 }] });
    const rows = await env.DB.prepare("SELECT enabled, lessons_per_day AS n FROM user_domains WHERE domain_id = 'be' AND user_id = (SELECT id FROM users WHERE email = 'a@x')").all<{ enabled: number; n: number }>();
    expect(rows.results).toEqual([{ enabled: 0, n: 4 }]);
  });

  it("is per user", async () => {
    await put({ domains: [{ id: "sd", enabled: false, lessonsPerDay: 0 }] });
    expect((await get("b@x")).domains.find((d) => d.id === "sd")).toMatchObject({ enabled: true, lessonsPerDay: 2 });
  });

  it("rejects an unknown or retired domain id with 400 and writes nothing", async () => {
    await env.DB.prepare("UPDATE domains SET retired = 1 WHERE id = 'saa'").run();
    for (const id of ["nope", "saa"]) {
      const res = await put({ domains: [{ id: "be", enabled: false, lessonsPerDay: 1 }, { id, enabled: true, lessonsPerDay: 1 }] });
      expect(res.status).toBe(400);
    }
    // every membership is as it was
    const changed = await env.DB.prepare("SELECT count(*) AS n FROM user_domains WHERE enabled <> 1 OR lessons_per_day IS NOT NULL").first<{ n: number }>();
    expect(changed!.n).toBe(0);
  });

  it("rejects lessonsPerDay outside 0..10 or non-integer, and malformed bodies", async () => {
    for (const lessonsPerDay of [11, -1, 1.5, "2"]) {
      expect((await put({ domains: [{ id: "sd", enabled: true, lessonsPerDay }] })).status).toBe(400);
    }
    expect((await put({ domains: [{ id: "sd", enabled: "yes", lessonsPerDay: 1 }] })).status).toBe(400);
    expect((await put({ domains: [{ id: "sd", enabled: true, lessonsPerDay: 1 }, { id: "sd", enabled: false, lessonsPerDay: 0 }] })).status).toBe(400);
    expect((await put({})).status).toBe(400);
  });

  it("takes effect on /api/today: a disabled domain gets no lesson", async () => {
    expect(JSON.stringify(await (await call("/api/today")).json())).toContain("sd1");
    await put({ domains: [{ id: "sd", enabled: false, lessonsPerDay: 2 }] });
    const plan = JSON.stringify(await (await call("/api/today")).json());
    expect(plan).not.toContain("sd1");
    expect(plan).toContain("be1");
  });
});
