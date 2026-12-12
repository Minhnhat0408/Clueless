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
  tracks: [{ id: "tech", name: "Tech", lessonsPerDay: 1, order: 0 }],
  domains: [{ id: "be", track: "tech", name: "Backend", order: 1 }],
  topics: [topicOf("t1", 1), topicOf("t2", 2), topicOf("p1", 3, true), topicOf("p2", 4, true)],
  cards: [],
  questions: [],
};

beforeEach(async () => {
  await env.DB.batch(
    ["tracks", "domains", "topics", "topic_progress"].map((t) => env.DB.prepare(`DELETE FROM ${t}`)),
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

  it("topics lists written topics only", async () => {
    const { results } = await env.DB.prepare(query("topics", 1)).all<{ id: string }>();
    expect(results.map((r) => r.id)).toEqual(["t1", "t2"]);
  });
});
