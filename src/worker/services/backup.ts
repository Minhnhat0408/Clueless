// Weekly progress backup to R2 (FR11). The backup format and restore SQL live in
// ../db/restore-sql.ts (no Workers types) so scripts/restore.ts can share them.
//
// Content tables are NOT backed up — they come from git via the seed.
import { studyDay } from "../../core/day";
import { PROGRESS_TABLES } from "../db/schema";
import { type BackupFile, type ProgressTable, restoreStatement, TABLES } from "../db/restore-sql";

export { toRestoreSql, type BackupFile, type ProgressTable } from "../db/restore-sql";

export const BACKUP_PREFIX = "backups/";
export const BACKUPS_KEPT = 8;
/**
 * Rows per SELECT. Large on purpose: D1 allows only ~50 queries per invocation
 * on Workers Free, and each table costs ⌊rows / PAGE_SIZE⌋ + 1 queries.
 */
export const PAGE_SIZE = 20_000;
const BACKUP_KEY = /^backups\/\d{4}-\d{2}-\d{2}\.json$/;

/**
 * Reads every progress table in pages of `pageSize` rows. Every row is also
 * turned into its restore statement, so a row that could not be restored
 * (≥ 90 KB statement) fails the weekly backup instead of the recovery.
 * Not a point-in-time snapshot (fine at 03:00 JST Sunday).
 */
export async function exportProgress(
  db: D1Database,
  { now = new Date(), pageSize = PAGE_SIZE }: { now?: Date; pageSize?: number } = {},
): Promise<BackupFile> {
  const tables: BackupFile["tables"] = {};
  for (const t of PROGRESS_TABLES) {
    const rows: Record<string, unknown>[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const { results } = await db
        .prepare(`SELECT * FROM ${t} ORDER BY ${TABLES[t].orderBy} LIMIT ? OFFSET ?`)
        .bind(pageSize, offset)
        .all<Record<string, unknown>>();
      for (const row of results) restoreStatement(t, row, pkLabel(t, row));
      rows.push(...results);
      if (results.length < pageSize) break;
    }
    tables[t] = rows;
  }
  return { version: 1, createdAt: now.toISOString(), tables };
}

/** `table(user_id=1, topic_id=x)` for error messages. */
function pkLabel(t: ProgressTable, row: Record<string, unknown>): string {
  const pk = TABLES[t].orderBy.split(", ").map((c) => `${c}=${String(row[c])}`);
  return `${t}(${pk.join(", ")})`;
}

/**
 * Writes `backups/<studyDay>.json` (a second run on the same study day
 * overwrites it), then deletes all but the newest 8 backups. On failure logs
 * `console.error("backup failed", err)` and rethrows; existing backups are untouched.
 */
export async function runBackup(
  env: { DB: D1Database; BACKUP: R2Bucket },
  now: Date,
): Promise<{ key: string; deleted: string[] }> {
  try {
    return await backupAndPrune(env, now);
  } catch (err) {
    console.error("backup failed", err);
    throw err;
  }
}

async function backupAndPrune(
  env: { DB: D1Database; BACKUP: R2Bucket },
  now: Date,
): Promise<{ key: string; deleted: string[] }> {
  const file = await exportProgress(env.DB, { now });
  const key = `${BACKUP_PREFIX}${studyDay(now)}.json`;
  await env.BACKUP.put(key, JSON.stringify(file), { httpMetadata: { contentType: "application/json" } });

  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.BACKUP.list({ prefix: BACKUP_PREFIX, cursor });
    keys.push(...page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  // Only our own `backups/YYYY-MM-DD.json` keys take part; they sort lexicographically by day.
  const deleted = keys
    .filter((k) => BACKUP_KEY.test(k))
    .sort()
    .reverse()
    .slice(BACKUPS_KEPT);
  for (let i = 0; i < deleted.length; i += 1000) await env.BACKUP.delete(deleted.slice(i, i + 1000));
  return { key, deleted };
}
