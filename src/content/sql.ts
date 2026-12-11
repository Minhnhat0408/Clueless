// ContentBundle → idempotent seed SQL. Node-free (runs in workerd tests too).
//
// Every row is upserted by id with `retired = 0, seed_rev = N`; afterwards ONE
// statement per content table retires every row not touched by this run.
// `seed_rev IS NOT N` is SQLite's null-safe `<>`: rows with a NULL seed_rev
// (never seeded) retire as well. Progress tables are never mentioned.
import type { ContentBundle } from "./schema";

/** D1 rejects statements > 100 KB; keep a margin. */
export const MAX_STATEMENT_BYTES = 90_000;

type SqlValue = string | number | null | undefined;

/** SQL literal: strings quoted with single-quote doubling, absent → NULL. */
export function sqlLiteral(v: SqlValue): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error(`non-finite number in seed: ${v}`);
    return String(v);
  }
  return `'${v.replaceAll("'", "''")}'`;
}

const json = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v));

const encoder = new TextEncoder();

function upsert(table: string, row: Record<string, SqlValue>, seedRev: number): string {
  const cols = Object.keys(row);
  const values = cols.map((c) => sqlLiteral(row[c]));
  const updates = cols.filter((c) => c !== "id").map((c) => `${c} = excluded.${c}`);
  const sql =
    `INSERT INTO ${table} (${[...cols, "retired", "seed_rev"].join(", ")}) ` +
    `VALUES (${[...values, "0", String(seedRev)].join(", ")}) ` +
    `ON CONFLICT(id) DO UPDATE SET ${updates.join(", ")}, retired = 0, seed_rev = ${seedRev}`;
  const bytes = encoder.encode(sql).length;
  if (bytes >= MAX_STATEMENT_BYTES) {
    throw new Error(
      `seed statement for ${table} "${String(row.id)}" is ${bytes} bytes (limit ${MAX_STATEMENT_BYTES}); split the content`,
    );
  }
  return sql;
}

export function toSeedSql(bundle: ContentBundle, seedRev: number): string[] {
  if (!Number.isSafeInteger(seedRev)) throw new Error(`seedRev must be an integer, got ${seedRev}`);
  const out: string[] = [];

  for (const t of bundle.tracks) {
    out.push(upsert("tracks", { id: t.id, name: t.name, lessons_per_day: t.lessonsPerDay, order_index: t.order }, seedRev));
  }
  for (const d of bundle.domains) {
    out.push(upsert("domains", { id: d.id, track_id: d.track, name: d.name, order_index: d.order }, seedRev));
  }
  for (const t of bundle.topics) {
    out.push(
      upsert(
        "topics",
        {
          id: t.id,
          domain_id: t.domain,
          title: t.title,
          order_index: t.order,
          roadmap_url: t.roadmap,
          lesson_md: t.lessonMd,
          pre_questions_json: json(t.preQuestions),
          sources_json: json(t.sources),
        },
        seedRev,
      ),
    );
  }
  for (const c of bundle.cards) {
    out.push(
      upsert("cards", { id: c.id, topic_id: c.topic, kind: c.kind, front: c.front, back: c.back, extra: c.extra }, seedRev),
    );
  }
  for (const q of bundle.questions) {
    const mcq = q.kind === "mcq" ? q : undefined;
    const free = q.kind === "free" ? q : undefined;
    out.push(
      upsert(
        "questions",
        {
          id: q.id,
          topic_id: q.topic,
          kind: q.kind,
          prompt: q.prompt,
          choices_json: json(mcq?.choices),
          answer_index: mcq?.answerIndex,
          explanation: mcq?.explanation,
          model_answer: free?.modelAnswer,
          rubric_json: json(free?.rubric),
          related_card_ids_json: json(free?.relatedCards),
        },
        seedRev,
      ),
    );
  }

  for (const table of ["tracks", "domains", "topics", "cards", "questions"]) {
    out.push(`UPDATE ${table} SET retired = 1 WHERE seed_rev IS NOT ${seedRev}`);
  }
  return out;
}
