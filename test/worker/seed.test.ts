import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { Card, ContentBundle } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";

async function seed(bundle: ContentBundle, seedRev: number) {
  const stmts = toSeedSql(bundle, seedRev);
  await env.DB.batch(stmts.map((s) => env.DB.prepare(s)));
}

function bundleWith(cards: Card[]): ContentBundle {
  return {
    tracks: [{ id: "tech", name: "Kỹ thuật", order: 0 }],
    domains: [{ id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 }],
    topics: [
      {
        id: "t1",
        domain: "be",
        title: "Indexes",
        order: 1,
        sources: ["https://example.com"],
        preQuestions: ["Why?"],
        lessonMd: "# Indexes\n\nIt's fast.",
        links: ["t2", "t3"],
      },
    ],
    cards,
    questions: [
      {
        id: "q1",
        topic: "t1",
        kind: "free",
        prompt: "Explain",
        modelAnswer: "Because",
        rubric: ["a", "b", "c"],
        relatedCards: ["c1"],
      },
    ],
  };
}

const card = (id: string, front = `front ${id}`): Card => ({ id, topic: "t1", kind: "qa", front, back: `back ${id}` });

async function retiredIds(table: string): Promise<string[]> {
  const { results } = await env.DB.prepare(`SELECT id FROM ${table} WHERE retired = 1 ORDER BY id`).all<{ id: string }>();
  return results.map((r) => r.id);
}

describe("seed", () => {
  // Don't rely on per-test storage isolation: start every test from empty tables.
  beforeEach(async () => {
    const tables = ["tracks", "domains", "topics", "cards", "questions", "users", "card_state", "review_log"];
    await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  });

  it("seeds domains.lessons_per_day and tracks.lessons_per_day as the sum over the track's domains", async () => {
    const bundle = bundleWith([card("c1")]);
    bundle.domains.push({ id: "sd", track: "tech", name: "System Design", order: 2, lessonsPerDay: 2 });
    await seed(bundle, 1);
    const d = await env.DB.prepare("SELECT id, lessons_per_day AS n FROM domains ORDER BY id").all<{ id: string; n: number }>();
    expect(d.results).toEqual([
      { id: "be", n: 1 },
      { id: "sd", n: 2 },
    ]);
    const t = await env.DB.prepare("SELECT lessons_per_day AS n FROM tracks WHERE id = 'tech'").first<{ n: number }>();
    expect(t!.n).toBe(3);
  });

  it("reseed preserves progress", async () => {
    await seed(bundleWith([card("c1"), card("c2")]), 1);

    await env.DB.prepare(
      "INSERT INTO users (id, email, created_at) VALUES (1, 'me@example.com', '2026-12-11T00:00:00.000Z')",
    ).run();
    await env.DB.prepare(
      "INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day) VALUES (1, 'c1', '{\"x\":1}', '2026-12-12T00:00:00.000Z', '2026-12-11')",
    ).run();
    await env.DB.prepare(
      "INSERT INTO review_log (user_id, client_review_id, card_id, rating, reviewed_at, study_day, duration_ms, revlog_json) VALUES (1, 'r1', 'c1', 3, '2026-12-11T01:00:00.000Z', '2026-12-11', 1200, '{}')",
    ).run();
    const stateBefore = await env.DB.prepare("SELECT * FROM card_state").all();
    const logBefore = await env.DB.prepare("SELECT * FROM review_log").all();

    await seed(bundleWith([card("c1", "front c1 (edited)")]), 2);

    const c1 = await env.DB.prepare("SELECT front, retired, seed_rev FROM cards WHERE id = 'c1'").first();
    expect(c1).toEqual({ front: "front c1 (edited)", retired: 0, seed_rev: 2 });
    expect(await retiredIds("cards")).toEqual(["c2"]);
    expect((await env.DB.prepare("SELECT * FROM card_state").all()).results).toEqual(stateBefore.results);
    expect((await env.DB.prepare("SELECT * FROM review_log").all()).results).toEqual(logBefore.results);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM users").first("n")).toBe(1);

    // topic lesson text with a quote survives the round trip
    expect(await env.DB.prepare("SELECT lesson_md FROM topics WHERE id = 't1'").first("lesson_md")).toBe(
      "# Indexes\n\nIt's fast.",
    );
  });

  it("round-trips topic links through links_json", async () => {
    await seed(bundleWith([card("c1")]), 1);
    const raw = await env.DB.prepare("SELECT links_json FROM topics WHERE id = 't1'").first<string>("links_json");
    expect(JSON.parse(raw!)).toEqual(["t2", "t3"]);
  });

  it("defaults links_json to '[]' for rows inserted without it", async () => {
    await env.DB.prepare(
      "INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json) VALUES ('nolinks', 'be', 'x', 9, '', '[]', '[]')",
    ).run();
    expect(await env.DB.prepare("SELECT links_json FROM topics WHERE id = 'nolinks'").first("links_json")).toBe("[]");
  });

  it("writes relatedCards of free and mcq questions to related_card_ids_json", async () => {
    const bundle = bundleWith([card("c1"), card("c2")]);
    bundle.questions.push(
      { id: "q2", topic: "t1", kind: "mcq", prompt: "Pick", choices: ["a", "b"], answerIndex: 0, explanation: "a", relatedCards: ["c2"] },
      { id: "q3", topic: "t1", kind: "mcq", prompt: "Pick", choices: ["a", "b"], answerIndex: 1, explanation: "b" },
    );
    await seed(bundle, 1);
    const { results } = await env.DB.prepare("SELECT id, related_card_ids_json AS r FROM questions ORDER BY id").all();
    expect(results).toEqual([
      { id: "q1", r: '["c1"]' },
      { id: "q2", r: '["c2"]' },
      { id: "q3", r: null },
    ]);
  });

  it("retire is exact at scale", async () => {
    const all = Array.from({ length: 120 }, (_, i) => card(`k${String(i + 1).padStart(3, "0")}`));
    const without57 = all.filter((c) => c.id !== "k057");

    await seed(bundleWith(all), 10);
    expect(await retiredIds("cards")).toEqual([]);

    await seed(bundleWith(without57), 11);
    expect(await retiredIds("cards")).toEqual(["k057"]);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM cards WHERE retired = 0").first("n")).toBe(119);

    await seed(bundleWith(all), 12);
    expect(await retiredIds("cards")).toEqual([]);
    expect(await env.DB.prepare("SELECT count(*) AS n FROM cards WHERE retired = 0").first("n")).toBe(120);
  });

  it("a reseed never touches users' own rows, not even on an id clash", async () => {
    await seed(bundleWith([card("c1")]), 1);
    await env.DB.batch(
      [
        "INSERT INTO domains (id, track_id, name, order_index, author_id) VALUES ('u2-d-x', 'mine', 'Own course', 1, 2)",
        "INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json, author_id) VALUES ('u2-l-x', 'u2-d-x', 'Own', 1, 'body', '[]', '[]', 2)",
        "INSERT INTO cards (id, topic_id, kind, front, back, author_id) VALUES ('u2-l-x-c01', 'u2-l-x', 'qa', 'f', 'b', 2)",
        "INSERT INTO questions (id, topic_id, kind, prompt, author_id) VALUES ('u2-l-x-q01', 'u2-l-x', 'free', 'p', 2)",
      ].map((s) => env.DB.prepare(s)),
    );
    const own = async () =>
      Promise.all(
        ["domains", "topics", "cards", "questions"].map(
          async (t) => (await env.DB.prepare(`SELECT * FROM ${t} WHERE author_id IS NOT NULL`).all()).results,
        ),
      );
    const before = await own();
    expect(before.flat()).toHaveLength(4);

    await seed(bundleWith([card("c1")]), 2);
    expect(await own()).toEqual(before);

    // The validator rejects such ids; the SQL must hold on its own.
    const clash = bundleWith([{ ...card("u2-l-x-c01"), topic: "t1" }]);
    clash.domains.push({ id: "u2-d-x", track: "tech", name: "Seed", order: 9, lessonsPerDay: 3 });
    clash.topics.push({ ...clash.topics[0]!, id: "u2-l-x" });
    clash.questions.push({ ...clash.questions[0]!, id: "u2-l-x-q01" });
    await seed(clash, 3);
    expect(await own()).toEqual(before);
  });

  it("retires rows whose seed_rev is NULL (e.g. inserted by hand)", async () => {
    await env.DB.prepare("INSERT INTO cards (id, topic_id, kind, front, back) VALUES ('manual', 't1', 'qa', 'f', 'b')").run();
    await env.DB.prepare("INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json) VALUES ('orphan', 'be', 'x', 9, '', '[]', '[]')").run();

    await seed(bundleWith([card("c1")]), 20);

    expect(await retiredIds("cards")).toContain("manual");
    expect(await retiredIds("topics")).toEqual(["orphan"]);
    expect(await retiredIds("tracks")).toEqual([]);
    expect(await retiredIds("domains")).toEqual([]);
    expect(await retiredIds("questions")).toEqual([]);
  });

  it("writes the course page columns, follows a change in domains.yaml and keeps a takedown", async () => {
    const shared = bundleWith([card("c1")]);
    Object.assign(shared.domains[0]!, { visibility: "public", summary: "S", description: "D", language: "English" });
    const course = () =>
      env.DB.prepare("SELECT visibility, share_slug, summary, description, language, taken_down_at FROM domains WHERE id = 'be'").first();

    await seed(shared, 1);
    expect(await course()).toEqual({
      visibility: "public", share_slug: "be", summary: "S", description: "D", language: "English", taken_down_at: null,
    });

    await env.DB.prepare("UPDATE domains SET taken_down_at = '2026-12-01T00:00:00.000Z' WHERE id = 'be'").run();
    await seed(bundleWith([card("c1")]), 2);
    expect(await course()).toEqual({
      visibility: "private", share_slug: null, summary: "", description: "", language: "", taken_down_at: "2026-12-01T00:00:00.000Z",
    });
  });
});
