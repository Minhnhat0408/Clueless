import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { Card, ContentBundle, Topic } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import type { LibraryResponse, LibraryTopicDetail, SearchHit, TodayPlan, TopicDetail } from "../../src/core/types";
import app from "../../src/worker/index";
import { joinSeedCourses } from "./join";

// ta (domain be) links to tb (domain dbs); tc (be) links to tb too but is retired by a second seed.
const topicOf = (id: string, domain: string, order: number, lessonMd: string, links: string[] = []): Topic => ({
  id,
  domain,
  title: `Title ${id}`,
  order,
  sources: ["https://example.com"],
  preQuestions: [`Why ${id}?`],
  lessonMd,
  links,
});

const card = (id: string, topic: string, kind: Card["kind"] = "qa"): Card => ({
  id,
  topic,
  kind,
  front: `front ${id}`,
  back: `back ${id}`,
});

function fixture(withC: boolean): ContentBundle {
  return {
    tracks: [{ id: "tech", name: "Kỹ thuật", order: 0 }],
    domains: [
      { id: "be", track: "tech", name: "Backend", order: 2, lessonsPerDay: 1 },
      { id: "dbs", track: "tech", name: "Databases", order: 1, lessonsPerDay: 1 },
    ],
    topics: [
      topicOf("ta", "be", 1, "# Lesson ta\n\nSee [[tb]] for the **zebra** pattern.", ["tb"]),
      topicOf("tb", "dbs", 2, "# Lesson tb\n\nPlain body about indexes."),
      ...(withC ? [topicOf("tc", "be", 2, "# Lesson tc\n\nRetired body [[tb]].", ["tb"])] : []),
    ],
    cards: [card("ta-c02", "ta", "cloze"), card("ta-c01", "ta"), card("tb-c01", "tb")],
    questions: [],
  };
}

async function seed(bundle: ContentBundle, rev: number) {
  await env.DB.batch(toSeedSql(bundle, rev).map((s) => env.DB.prepare(s)));
}

const A = "a@x";

function call(path: string, init: RequestInit = {}, email = A) {
  return app.request(path, init, { ...env, DEV_BYPASS_AUTH: "1", DEV_USER_EMAIL: email });
}

const post = (path: string, body?: unknown) =>
  call(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const getJson = async <T>(path: string): Promise<T> => (await call(path)).json() as Promise<T>;

async function progressCount(): Promise<number> {
  const row = await env.DB.prepare("SELECT count(*) AS n FROM topic_progress").first<{ n: number }>();
  return row!.n;
}

beforeEach(async () => {
  await env.DB.exec(
    "DELETE FROM user_domains; DELETE FROM topic_progress; DELETE FROM card_state; DELETE FROM review_log; DELETE FROM users; DELETE FROM cards; DELETE FROM topics; DELETE FROM domains; DELETE FROM tracks; DELETE FROM questions",
  );
  await seed(fixture(true), 1);
  await seed(fixture(false), 2); // tc is retired by the second seed
  await joinSeedCourses(A);
});

describe("GET /api/library", () => {
  it("lists tracks, domains and topics in domains.yaml order, hiding retired topics", async () => {
    const lib = await getJson<LibraryResponse>("/api/library");
    expect(lib).toEqual({
      tracks: [
        {
          id: "tech",
          name: "Kỹ thuật",
          domains: [
            {
              id: "dbs",
              name: "Databases",
              trackId: "tech",
              enabled: true,
              topics: [{ id: "tb", title: "Title tb", domainId: "dbs", order: 2, status: "new", section: null, links: [] }],
            },
            {
              id: "be",
              name: "Backend",
              trackId: "tech",
              enabled: true,
              topics: [{ id: "ta", title: "Title ta", domainId: "be", order: 1, status: "new", section: null, links: ["tb"] }],
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(lib)).not.toContain('"tc"');
  });

  it("lists every live domain, empty ones with no topics, and hides retired domains", async () => {
    const bundle = fixture(false);
    bundle.domains.push({ id: "sd", track: "tech", name: "System Design", order: 3, lessonsPerDay: 1 });
    bundle.tracks.push({ id: "jp", name: "Tiếng Nhật", order: 1 });
    bundle.domains.push({ id: "jp-biz", track: "jp", name: "JP Business", order: 1, lessonsPerDay: 1 });
    await seed(bundle, 3);
    await joinSeedCourses(A); // the two new ones
    let lib = await getJson<LibraryResponse>("/api/library");
    expect(lib.tracks.map((t) => [t.id, t.domains.map((d) => [d.id, d.topics.length])])).toEqual([
      ["tech", [["dbs", 1], ["be", 1], ["sd", 0]]],
      ["jp", [["jp-biz", 0]]],
    ]);
    expect(lib.tracks[0]!.domains[2]).toEqual({ id: "sd", name: "System Design", trackId: "tech", enabled: true, topics: [] });

    await seed(fixture(false), 4); // sd and jp-biz (and track jp) leave domains.yaml → retired
    lib = await getJson<LibraryResponse>("/api/library");
    expect(lib.tracks.map((t) => [t.id, t.domains.map((d) => d.id)])).toEqual([["tech", ["dbs", "be"]]]);
  });

  it("marks a domain the user turned off as enabled: false, still listing its topics", async () => {
    const me = await getJson<{ userId: number }>("/api/me");
    await env.DB.prepare("INSERT INTO user_domains (user_id, domain_id, enabled, lessons_per_day) VALUES (?, 'be', 0, 1) ON CONFLICT (user_id, domain_id) DO UPDATE SET enabled = 0, lessons_per_day = 1").bind(me.userId).run();
    const lib = await getJson<LibraryResponse>("/api/library");
    const byId = new Map(lib.tracks.flatMap((t) => t.domains).map((d) => [d.id, d]));
    expect(byId.get("be")).toMatchObject({ enabled: false });
    expect(byId.get("be")!.topics.map((t) => t.id)).toEqual(["ta"]);
    expect(byId.get("dbs")).toMatchObject({ enabled: true });
    // lessons still open
    expect((await call("/api/library/topics/ta")).status).toBe(200);
  });

  it("drops links to retired topics and tracks status new → started → done", async () => {
    await env.DB.prepare("UPDATE topics SET links_json = '[\"tb\",\"tc\",\"gone\"]' WHERE id = 'ta'").run();
    const topicA = async () => (await getJson<LibraryResponse>("/api/library")).tracks[0]!.domains[1]!.topics[0]!;
    expect((await topicA()).links).toEqual(["tb"]);
    expect((await topicA()).status).toBe("new");
    expect((await post("/api/topics/ta/start", { preAnswers: ["x"] })).status).toBe(200);
    expect((await topicA()).status).toBe("started");
    expect((await post("/api/topics/ta/complete")).status).toBe(200);
    expect((await topicA()).status).toBe("done");
  });
});

describe("backlinks", () => {
  it("GET /api/topics/:id lists live topics linking to it, not retired ones", async () => {
    const b = await getJson<TopicDetail>("/api/topics/tb");
    expect(b.backlinks).toEqual([{ id: "ta", title: "Title ta" }]);
    const a = await getJson<TopicDetail>("/api/topics/ta");
    expect(a.backlinks).toEqual([]);
  });

  it("orders backlinks by order_index", async () => {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json, links_json, retired, seed_rev) VALUES ('td', 'dbs', 'Title td', 0, '', '[]', '[]', '[\"tb\"]', 0, 2)",
      ),
    ]);
    const b = await getJson<TopicDetail>("/api/topics/tb");
    expect(b.backlinks.map((l) => l.id)).toEqual(["td", "ta"]);
  });
});

describe("GET /api/library/search", () => {
  const search = (q: string) => call(`/api/library/search?q=${encodeURIComponent(q)}`);

  it("a literal % matches nothing when no topic contains one", async () => {
    const res = await search("%");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hits: [] });
    expect(await (await search("_")).json()).toEqual({ hits: [] });
  });

  it("rejects an empty (or blank) query and one over 100 characters", async () => {
    for (const q of ["", "   ", "x".repeat(101)]) {
      const res = await search(q);
      expect(res.status, q).toBe(400);
      expect(await res.json()).toEqual({ error: "bad_query" });
    }
    const missing = await call("/api/library/search");
    expect(missing.status).toBe(400);
    expect((await search("x".repeat(100))).status).toBe(200);
  });

  it("matches titles first, then lesson content (even for a topic never started) with a snippet", async () => {
    const title = (await (await search("Title tb")).json()) as { hits: SearchHit[] };
    expect(title.hits.map((h) => h.id)).toEqual(["tb"]);
    expect(title.hits[0]).toMatchObject({ domainName: "Databases", status: "new" });

    const body = (await (await search("zebra")).json()) as { hits: SearchHit[] };
    expect(body.hits.map((h) => h.id)).toEqual(["ta"]);
    const snippet = body.hits[0]!.snippet!;
    expect(snippet.length).toBeLessThanOrEqual(160);
    expect(snippet).toContain("zebra");
    expect(snippet).not.toMatch(/[#`*]|\[\[/);

    // "Title" hits both titles; "lesson" hits content only; title matches come first.
    await env.DB.prepare("UPDATE topics SET title = 'Indexes' WHERE id = 'tb'").run();
    const mixed = (await (await search("index")).json()) as { hits: SearchHit[] };
    expect(mixed.hits.map((h) => h.id)).toEqual(["tb"]);
    await env.DB.prepare("UPDATE topics SET title = 'zebra crossing' WHERE id = 'tb'").run();
    const both = (await (await search("zebra")).json()) as { hits: SearchHit[] };
    expect(both.hits.map((h) => h.id)).toEqual(["tb", "ta"]);
  });

  it("matches and snippets a gloss by its surface only (no markup, no translation)", async () => {
    await env.DB.prepare("UPDATE topics SET lesson_md = ? WHERE id = 'ta'").bind("この{冗長化|じょうちょうか|dự phòng}は大事").run();
    const hit = (await (await search("冗長化は")).json()) as { hits: SearchHit[] };
    expect(hit.hits.map((h) => h.id)).toEqual(["ta"]);
    expect(hit.hits[0]!.snippet).toBe("この冗長化は大事");
    expect(await (await search("dự phòng")).json()).toEqual({ hits: [] });
  });

  it("windows the snippet around a match deep in a long lesson and caps hits at 30", async () => {
    const long = `${"filler ".repeat(100)}needle ${"tail ".repeat(100)}`;
    await env.DB.prepare("UPDATE topics SET lesson_md = ? WHERE id = 'ta'").bind(long).run();
    const res = (await (await search("needle")).json()) as { hits: SearchHit[] };
    expect(res.hits[0]!.snippet!.length).toBeLessThanOrEqual(160);
    expect(res.hits[0]!.snippet).toContain("needle");

    const stmts = Array.from({ length: 40 }, (_, i) =>
      env.DB.prepare(
        "INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json, retired, seed_rev) VALUES (?, 'be', ?, ?, '', '[]', '[]', 0, 2)",
      ).bind(`bulk-${i}`, `Bulk ${i}`, 10 + i),
    );
    await env.DB.batch(stmts);
    const many = (await (await search("Bulk")).json()) as { hits: SearchHit[] };
    expect(many.hits).toHaveLength(30);
  });

  it("folds Vietnamese case: đọc finds a title Đọc … and a body with ĐỌC", async () => {
    await env.DB.prepare("UPDATE topics SET title = 'Đọc EXPLAIN' WHERE id = 'tb'").run();
    await env.DB.prepare("UPDATE topics SET lesson_md = 'Hãy ĐỌC kỹ plan trước khi sửa.' WHERE id = 'ta'").run();
    const res = (await (await search("đọc")).json()) as { hits: SearchHit[] };
    expect(res.hits.map((h) => h.id)).toEqual(["tb", "ta"]);
    expect(res.hits[1]!.snippet).toContain("ĐỌC");
    // Decomposed input (NFD) matches the composed (NFC) stored text too.
    const nfd = (await (await search("ở ĐÂU".normalize("NFD"))).json()) as { hits: SearchHit[] };
    expect(nfd.hits).toEqual([]);
    await env.DB.prepare("UPDATE topics SET lesson_md = 'Ở đâu cũng được.' WHERE id = 'tb'").run();
    const again = (await (await search("ở ĐÂU".normalize("NFD"))).json()) as { hits: SearchHit[] };
    expect(again.hits.map((h) => h.id)).toEqual(["tb"]);
  });

  it("never returns retired topics", async () => {
    expect(await (await search("Retired body")).json()).toEqual({ hits: [] });
  });

  it("treats %, _ and \ in the query literally", async () => {
    await env.DB.prepare("UPDATE topics SET lesson_md = '100% sure_thing' WHERE id = 'tb'").run();
    const pct = (await (await search("100%")).json()) as { hits: SearchHit[] };
    expect(pct.hits.map((h) => h.id)).toEqual(["tb"]);
    const us = (await (await search("sure_thing")).json()) as { hits: SearchHit[] };
    expect(us.hits.map((h) => h.id)).toEqual(["tb"]);
    expect(await (await search("sure%thing")).json()).toEqual({ hits: [] });
  });
});

describe("GET /api/library/topics/:id", () => {
  it("is free to read: returns the lesson and cards without writing any progress", async () => {
    const res = await call("/api/library/topics/ta");
    expect(res.status).toBe(200);
    const d = (await res.json()) as LibraryTopicDetail;
    expect(d.topic).toEqual({
      id: "ta",
      title: "Title ta",
      domainName: "Backend",
      trackId: "tech",
      roadmapUrl: null,
      sources: ["https://example.com"],
    });
    expect(d.status).toBe("new");
    expect(d.lessonMd).toContain("zebra");
    expect(d.cards).toEqual([
      { id: "ta-c01", kind: "qa", front: "front ta-c01", back: "back ta-c01", extra: null },
      { id: "ta-c02", kind: "cloze", front: "front ta-c02", back: "back ta-c02", extra: null },
    ]);
    expect(d.backlinks).toEqual([]);
    expect(d.roadmapSummary).toBeNull();
    expect((await getJson<LibraryTopicDetail>("/api/library/topics/tb")).backlinks).toEqual([
      { id: "ta", title: "Title ta" },
    ]);

    expect(await progressCount()).toBe(0);
    const plan = await getJson<TodayPlan>("/api/today");
    expect(plan.lessons.find((l) => l.domainId === "be")!.topic).toEqual({ id: "ta", title: "Title ta", domainName: "Backend" });
  });

  it("reports the user's status and hides retired cards", async () => {
    await env.DB.prepare("UPDATE cards SET retired = 1 WHERE id = 'ta-c02'").run();
    await post("/api/topics/ta/start", { preAnswers: ["x"] });
    const d = await getJson<LibraryTopicDetail>("/api/library/topics/ta");
    expect(d.status).toBe("started");
    expect(d.cards.map((c) => c.id)).toEqual(["ta-c01"]);
  });

  it("404s for a retired or unknown topic", async () => {
    for (const id of ["tc", "nope"]) {
      const res = await call(`/api/library/topics/${id}`);
      expect(res.status, id).toBe(404);
      expect(await res.json()).toEqual({ error: "topic not found" });
    }
  });
});

describe("planned topics", () => {
  /** fixture(false) plus a planned topic tp (dbs, order 0, section Internet) that ta links to. */
  function withPlanned(): ContentBundle {
    const b = fixture(false);
    b.topics = b.topics.map((t) => (t.id === "ta" ? { ...t, section: "Databases", links: ["tb", "tp"] } : t));
    b.topics.push({
      ...topicOf("tp", "dbs", 0, ""),
      preQuestions: [],
      planned: true,
      section: "Internet",
      roadmapSummary: "> Quoted roadmap summary (roadmap.sh)",
    });
    return b;
  }

  beforeEach(async () => {
    await seed(withPlanned(), 3);
  });

  it("GET /api/library lists a planned topic with status planned and its section", async () => {
    const lib = await getJson<LibraryResponse>("/api/library");
    const dbs = lib.tracks[0]!.domains[0]!;
    expect(dbs.topics[0]).toEqual({
      id: "tp",
      title: "Title tp",
      domainId: "dbs",
      order: 0,
      status: "planned",
      section: "Internet",
      links: [],
    });
    const ta = lib.tracks[0]!.domains[1]!.topics[0]!;
    expect(ta).toMatchObject({ id: "ta", section: "Databases", status: "new", links: ["tb", "tp"] });
  });

  it("GET /api/library/topics/<planned> returns the summary page data and never writes the DB", async () => {
    const before = await env.DB.prepare(
      "SELECT (SELECT count(*) FROM topic_progress) + (SELECT count(*) FROM card_state) + (SELECT count(*) FROM question_state) AS n",
    ).first<{ n: number }>();
    const res = await call("/api/library/topics/tp");
    expect(res.status).toBe(200);
    const d = (await res.json()) as LibraryTopicDetail;
    expect(d.status).toBe("planned");
    expect(d.lessonMd).toBe("");
    expect(d.cards).toEqual([]);
    expect(d.roadmapSummary).toBe("> Quoted roadmap summary (roadmap.sh)");
    expect(d.backlinks).toEqual([{ id: "ta", title: "Title ta" }]);
    const after = await env.DB.prepare(
      "SELECT (SELECT count(*) FROM topic_progress) + (SELECT count(*) FROM card_state) + (SELECT count(*) FROM question_state) AS n",
    ).first<{ n: number }>();
    expect(after).toEqual(before);
    expect(await progressCount()).toBe(0);
  });

  it("search reports a planned topic's status as planned", async () => {
    const res = (await (await call("/api/library/search?q=Title%20tp")).json()) as { hits: SearchHit[] };
    expect(res.hits).toEqual([{ id: "tp", title: "Title tp", domainName: "Databases", status: "planned", snippet: null }]);
  });

  it("the lesson routes refuse a planned topic (404), so it can never be started", async () => {
    expect((await call("/api/topics/tp")).status).toBe(404);
    expect((await post("/api/topics/tp/start", { preAnswers: [] })).status).toBe(404);
    expect((await post("/api/topics/tp/complete")).status).toBe(404);
    expect(await progressCount()).toBe(0);
  });
});

describe("auth", () => {
  it("requires Access on every library route", async () => {
    const noBypass = { ...env, DEV_BYPASS_AUTH: "", ACCESS_AUD: "aud", ACCESS_TEAM: "team" };
    for (const path of ["/api/library", "/api/library/search?q=a", "/api/library/topics/ta"]) {
      const res = await app.request(path, { headers: { Origin: "http://localhost" } }, noBypass);
      expect(res.status, path).toBe(401);
    }
  });
});
