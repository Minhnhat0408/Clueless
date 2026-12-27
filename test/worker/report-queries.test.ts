import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { ContentBundle, Topic } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import reportSql from "../../scripts/report-queries.sql?raw";

/** `-- name: key` blocks, comments stripped (same parsing as scripts/report.ts loadQueries). */
function query(name: string, userId: number): string {
  for (const block of reportSql.split(/^-- name: /m).slice(1)) {
    const [head, ...rest] = block.split("\n");
    if (head!.trim() !== name) continue;
    const sql = rest.filter((l) => !l.trimStart().startsWith("--")).join("\n").trim();
    return sql.replaceAll(":user_id", String(userId)).replaceAll(":since", "'2026-11-12'");
  }
  throw new Error(`missing query ${name}`);
}

const topicOf = (id: string, order: number, planned = false): Topic => ({
  id,
  domain: "be",
  title: `Title ${id}`,
  order,
  sources: [],
  preQuestions: planned ? [] : ["Why?"],
  lessonMd: planned ? "" : `# ${id}`,
  links: [],
  ...(planned ? { planned: true as const } : {}),
});

const bundle: ContentBundle = {
  tracks: [
    { id: "tech", name: "Tech", order: 0 },
    { id: "mine", name: "My courses", order: 1 },
  ],
  domains: [{ id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 }],
  topics: [topicOf("t1", 1), topicOf("t2", 2), topicOf("p1", 3, true), topicOf("p2", 4, true)],
  cards: [{ id: "t1-c01", topic: "t1", kind: "qa", front: "seed", back: "b" }],
  questions: [{ id: "t1-q01", topic: "t1", kind: "free", prompt: "seed", modelAnswer: "a", rubric: ["r"] }],
};

beforeEach(async () => {
  await env.DB.batch(
    ["tracks", "domains", "topics", "cards", "questions", "topic_progress", "card_state", "review_log", "test_attempts", "card_flags"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
  );
  await env.DB.batch(toSeedSql(bundle, 1).map((s) => env.DB.prepare(s)));
});

describe("scripts/report-queries.sql", () => {
  it("runway counts written topics only", async () => {
    await env.DB.prepare(
      "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day) VALUES (1, 't1', 'x', 'x', '2026-12-01')",
    ).run();
    const { results } = await env.DB.prepare(query("runway", 1)).all();
    expect(results).toEqual([{ track_id: "tech", remaining_topics: 1 }]);
  });

  it("leaves users' own courses out of every query", async () => {
    await env.DB.batch(
      [
        "INSERT INTO domains (id, track_id, name, order_index, author_id) VALUES ('u1-d-x', 'mine', 'Own', 1, 1)",
        "INSERT INTO topics (id, domain_id, title, order_index, lesson_md, pre_questions_json, sources_json, author_id) VALUES ('u1-l-x', 'u1-d-x', 'Own', 1, 'body', '[]', '[]', 1)",
        "INSERT INTO cards (id, topic_id, kind, front, back, author_id) VALUES ('u1-l-x-c01', 'u1-l-x', 'qa', 'own', 'b', 1)",
        "INSERT INTO questions (id, topic_id, kind, prompt, author_id) VALUES ('u1-l-x-q01', 'u1-l-x', 'free', 'own', 1)",
        ...["t1", "u1-l-x"].flatMap((t, i) => [
          `INSERT INTO test_attempts (user_id, client_attempt_id, question_id, study_day, answered_at, score) VALUES (1, 'a${i}', '${t}-q01', '2026-12-01', 'x', 0)`,
          `INSERT INTO card_flags (user_id, card_id, reason, created_at) VALUES (1, '${t}-c01', 'r', 'x')`,
          `INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, suspended) VALUES (1, '${t}-c01', '{}', 'x', 1)`,
          `INSERT INTO review_log (user_id, client_review_id, card_id, rating, reviewed_at, study_day) VALUES (1, 'r${i}', '${t}-c01', 3, 'x', '2026-12-01')`,
        ]),
      ].map((s) => env.DB.prepare(s)),
    );
    const all = async (name: string) => (await env.DB.prepare(query(name, 1)).all()).results;
    for (const name of ["topics", "attempts", "flags", "leeches", "grading_notes", "runway"]) {
      const rows = await all(name);
      expect(rows, name).not.toHaveLength(0);
      expect(JSON.stringify(rows), name).not.toMatch(/u1-|mine|own/);
    }
    expect(await all("reviews")).toHaveLength(1);
  });

  it("topics lists written topics only", async () => {
    const { results } = await env.DB.prepare(query("topics", 1)).all<{ id: string }>();
    expect(results.map((r) => r.id)).toEqual(["t1", "t2"]);
  });
});
