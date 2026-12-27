// ContentBundle → idempotent seed SQL. Node-free (runs in workerd tests too).
//
// Every row is upserted by id with `retired = 0, seed_rev = N`; afterwards ONE
// statement per content table retires every row not touched by this run.
// `seed_rev IS NOT N` is SQLite's null-safe `<>`: rows with a NULL seed_rev
// (never seeded) retire as well. Progress tables are never mentioned.
// Rows a user wrote (author_id not NULL) are never retired, and never overwritten even on an id clash.
import type { ContentBundle } from "./schema";

/** D1 rejects statements > 100 KB; keep a margin. */
export const MAX_STATEMENT_BYTES = 90_000;

export type SqlValue = string | number | boolean | null | undefined;

/** SQL literal: strings quoted with single-quote doubling, booleans → 0/1, absent → NULL. */
export function sqlLiteral(v: SqlValue): string {
  if (v === null || v === undefined) return "NULL";
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error(`non-finite number in SQL literal: ${v}`);
    return String(v);
  }
  return `'${v.replaceAll("'", "''")}'`;
}

const json = (v: unknown): string | null => (v === undefined ? null : JSON.stringify(v));

const encoder = new TextEncoder();

/** Throws unless `sql` is under MAX_STATEMENT_BYTES (UTF-8); `what` names the row in the error. */
export function assertStatementSize(sql: string, what: string, hint = "split the content"): string {
  const bytes = encoder.encode(sql).length;
  if (bytes >= MAX_STATEMENT_BYTES) {
    throw new Error(`statement for ${what} is ${bytes} bytes (limit ${MAX_STATEMENT_BYTES}); ${hint}`);
  }
  return sql;
}

/** Content tables that also hold users' own rows (author_id); tracks are seed-only. */
const hasAuthor = (table: string): boolean => table !== "tracks";

function upsert(table: string, row: Record<string, SqlValue>, seedRev: number): string {
  const cols = Object.keys(row);
  const values = cols.map((c) => sqlLiteral(row[c]));
  const updates = cols.filter((c) => c !== "id").map((c) => `${c} = excluded.${c}`);
  const sql =
    `INSERT INTO ${table} (${[...cols, "retired", "seed_rev"].join(", ")}) ` +
    `VALUES (${[...values, "0", String(seedRev)].join(", ")}) ` +
    `ON CONFLICT(id) DO UPDATE SET ${updates.join(", ")}, retired = 0, seed_rev = ${seedRev}` +
    (hasAuthor(table) ? ` WHERE ${table}.author_id IS NULL` : "");
  return assertStatementSize(sql, `seed ${table} "${String(row.id)}"`);
}

export function toSeedSql(bundle: ContentBundle, seedRev: number): string[] {
  if (!Number.isSafeInteger(seedRev)) throw new Error(`seedRev must be an integer, got ${seedRev}`);
  const out: string[] = [];

  for (const t of bundle.tracks) {
    // tracks.lessons_per_day stays NOT NULL until the planner reads domains: write the sum of the track's domains.
    const lessonsPerDay = bundle.domains.filter((d) => d.track === t.id).reduce((sum, d) => sum + d.lessonsPerDay, 0);
    out.push(upsert("tracks", { id: t.id, name: t.name, lessons_per_day: lessonsPerDay, order_index: t.order }, seedRev));
  }
  for (const d of bundle.domains) {
    const visibility = d.visibility ?? "private";
    out.push(
      upsert(
        "domains",
        {
          id: d.id,
          track_id: d.track,
          name: d.name,
          order_index: d.order,
          lessons_per_day: d.lessonsPerDay,
          owner_only: d.ownerOnly ? 1 : 0,
          // Always written, so dropping a field from domains.yaml resets it. taken_down_at is never touched: a
          // reseed must not undo a takedown.
          visibility,
          share_slug: visibility === "private" ? null : d.id,
          summary: d.summary ?? "",
          description: d.description ?? "",
          language: d.language ?? "",
        },
        seedRev,
      ),
    );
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
          links_json: json(t.links),
          // Always written (0 / NULL for a lesson) so a planned → real reseed clears them.
          planned: t.planned === true,
          section: t.section ?? null,
          roadmap_summary: t.roadmapSummary ?? null,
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
          related_card_ids_json: json(q.relatedCards),
        },
        seedRev,
      ),
    );
  }

  for (const table of ["tracks", "domains", "topics", "cards", "questions"]) {
    const seedOnly = hasAuthor(table) ? " AND author_id IS NULL" : "";
    out.push(`UPDATE ${table} SET retired = 1 WHERE seed_rev IS NOT ${seedRev}${seedOnly}`);
  }
  return out;
}
