// Weekly progress backup to R2 (FR11). The backup format and restore SQL live in
// ../db/restore-sql.ts (no Workers types) so scripts/restore.ts can share them.
//
// Layout (bucket clueless-backup):
//   backups/<studyDay>/<table>.json   one version-1 BackupFile per progress table, holding only that table
//   backups/latest.json               { studyDay, createdAt, tables: { <table>: rows }, rows } of the last good run
// Content tables are NOT backed up — they come from git via the seed.
//
// Free-plan budget: one table in memory at a time; D1 reads ⌊rows / PAGE_SIZE⌋ + 1 per table, R2 writes
// 11 + 1, plus one list and at most a few deletes per run.
import { studyDay } from "../../core/day";
import { MAX_STATEMENT_BYTES } from "../../content/sql";
import { PROGRESS_TABLES } from "../db/schema";
import { type ProgressTable, restoreSizeBound, TABLES } from "../db/restore-sql";

export { mergeBackupFiles, toRestoreSql, type BackupFile, type ProgressTable } from "../db/restore-sql";

export const BACKUP_PREFIX = "backups/";
export const LATEST_KEY = "backups/latest.json";
/** Study days kept (each day = one prefix of per-table objects, or a legacy single file). */
export const BACKUPS_KEPT = 8;
/**
 * Rows per SELECT. Large on purpose: D1 allows only ~50 queries per invocation
 * on Workers Free, and each table costs ⌊rows / PAGE_SIZE⌋ + 1 queries.
 */
export const PAGE_SIZE = 20_000;
/** `backups/<day>/<table>.json` (current) or `backups/<day>.json` (legacy single file). */
const BACKUP_KEY = /^backups\/(\d{4}-\d{2}-\d{2})(?:\/[a-z_]+\.json|\.json)$/;

export interface LatestBackup {
  studyDay: string;
  createdAt: string;
  tables: Record<string, number>;
  rows: number;
}

/** `table(user_id=1, topic_id=x)` for error messages. */
function pkLabel(t: ProgressTable, row: Record<string, unknown>): string {
  const pk = TABLES[t].orderBy.split(", ").map((c) => `${c}=${String(row[c])}`);
  return `${t}(${pk.join(", ")})`;
}

/**
 * One table as the JSON text of a version-1 BackupFile, read page by page. Each row's serialized size is
 * checked against the restore limit (restoreSizeBound ≥ the real INSERT), so a row that could not be
 * restored fails the weekly backup instead of the recovery.
 */
async function exportTable(
  db: D1Database,
  t: ProgressTable,
  createdAt: string,
  pageSize: number,
): Promise<{ body: string; rows: number }> {
  const parts: string[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { results } = await db
      .prepare(`SELECT * FROM ${t} ORDER BY ${TABLES[t].orderBy} LIMIT ? OFFSET ?`)
      .bind(pageSize, offset)
      .all<Record<string, unknown>>();
    for (const row of results) {
      const json = JSON.stringify(row);
      const bound = restoreSizeBound(json);
      if (bound >= MAX_STATEMENT_BYTES) {
        throw new Error(
          `row ${pkLabel(t, row)} could need ~${bound} bytes as a restore statement (limit ${MAX_STATEMENT_BYTES}); row too large to restore in one statement`,
        );
      }
      parts.push(json);
    }
    if (results.length < pageSize) break;
  }
  const head = `{"version":1,"createdAt":${JSON.stringify(createdAt)},"tables":{${JSON.stringify(t)}:[`;
  return { body: `${head}${parts.join(",")}]}}`, rows: parts.length };
}

/**
 * Writes `backups/<studyDay>/<table>.json` for every progress table (a second run on the same study day
 * overwrites them), then `backups/latest.json`, then deletes all but the newest 8 study days. Not a
 * point-in-time snapshot (fine at 03:00 JST Sunday). On failure logs `console.error("backup failed", err)`,
 * removes the objects this run already wrote (and latest.json if it names this same study day), and rethrows;
 * other days are untouched.
 */
export async function runBackup(
  env: { DB: D1Database; BACKUP: R2Bucket },
  now: Date,
  { pageSize = PAGE_SIZE }: { pageSize?: number } = {},
): Promise<{ day: string; keys: string[]; deleted: string[] }> {
  const day = studyDay(now);
  const createdAt = now.toISOString();
  const written: string[] = [];
  const counts: Record<string, number> = {};
  try {
    for (const t of PROGRESS_TABLES) {
      const { body, rows } = await exportTable(env.DB, t, createdAt, pageSize);
      const key = `${BACKUP_PREFIX}${day}/${t}.json`;
      await env.BACKUP.put(key, body, { httpMetadata: { contentType: "application/json" } });
      written.push(key);
      counts[t] = rows;
    }
    const latest: LatestBackup = {
      studyDay: day,
      createdAt,
      tables: counts,
      rows: Object.values(counts).reduce((a, b) => a + b, 0),
    };
    await env.BACKUP.put(LATEST_KEY, JSON.stringify(latest), { httpMetadata: { contentType: "application/json" } });
  } catch (err) {
    console.error("backup failed", err);
    if (written.length > 0) {
      await env.BACKUP.delete(written).catch(() => {});
      // A same-day rerun just removed objects latest.json may point at: drop it rather than let it lie.
      const latest = (await (await env.BACKUP.get(LATEST_KEY).catch(() => null))?.json().catch(() => null)) as
        | Partial<LatestBackup>
        | null
        | undefined;
      if (latest?.studyDay === day) await env.BACKUP.delete(LATEST_KEY).catch(() => {});
    }
    throw err;
  }
  let deleted: string[];
  try {
    deleted = await prune(env.BACKUP);
  } catch (err) {
    // The new backup and latest.json are already written, so keep them (no rollback); only pruning failed.
    console.error("backup failed during prune: today's backup is written and safe, old backups were not pruned", err);
    throw err;
  }
  return { day, keys: [...written].sort(), deleted };
}

/** Deletes every backup object of all but the newest BACKUPS_KEPT study days. Returns the deleted keys. */
async function prune(bucket: R2Bucket): Promise<string[]> {
  const byDay = new Map<string, string[]>();
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: BACKUP_PREFIX, cursor });
    for (const { key } of page.objects) {
      const day = BACKUP_KEY.exec(key)?.[1];
      if (day) byDay.set(day, [...(byDay.get(day) ?? []), key]);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  const old = [...byDay.keys()].sort().reverse().slice(BACKUPS_KEPT);
  const deleted = old.flatMap((d) => byDay.get(d)!);
  for (let i = 0; i < deleted.length; i += 1000) await bucket.delete(deleted.slice(i, i + 1000));
  return deleted;
}
