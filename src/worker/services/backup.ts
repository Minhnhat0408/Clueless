// Weekly progress backup to R2 + restore SQL (FR11).
//
// Runtime-agnostic on purpose: no `cloudflare:*` or node imports and only
// type references to D1/R2, so scripts/restore.ts (tsx, node) can import
// `toRestoreSql` from here as well as the worker cron (Task 13 → runBackup).
//
// Content tables are NOT backed up — they come from git via the seed.
import { getTableConfig, type SQLiteTable } from "drizzle-orm/sqlite-core";
import { assertStatementSize, sqlLiteral, type SqlValue } from "../../content/sql";
import { studyDay } from "../../core/day";
import {
  cardFlags,
  cardState,
  dayFlags,
  notificationLog,
  PROGRESS_TABLES,
  pushSubscriptions,
  questionState,
  reviewLog,
  settings,
  testAttempts,
  topicProgress,
  users,
} from "../db/schema";

export type ProgressTable = (typeof PROGRESS_TABLES)[number];

export type BackupFile = {
  version: 1;
  createdAt: string;
  /** Raw SQLite rows (snake_case column names), keyed by progress table name. */
  tables: Record<string, Record<string, unknown>[]>;
};

export const BACKUP_PREFIX = "backups/";
export const BACKUPS_KEPT = 8;
/**
 * Rows per SELECT. Large on purpose: D1 allows only ~50 queries per invocation
 * on Workers Free, and each table costs ⌊rows / PAGE_SIZE⌋ + 1 queries.
 */
export const PAGE_SIZE = 20_000;
const BACKUP_KEY = /^backups\/\d{4}-\d{2}-\d{2}\.json$/;

/**
 * Every progress table with its drizzle definition (→ column allowlist) and a
 * stable ORDER BY for LIMIT/OFFSET paging. A `Record` over PROGRESS_TABLES so a
 * new progress table without an entry here fails typecheck.
 */
const TABLES: Record<ProgressTable, { def: SQLiteTable; orderBy: string }> = {
  users: { def: users, orderBy: "id" },
  topic_progress: { def: topicProgress, orderBy: "user_id, topic_id" },
  card_state: { def: cardState, orderBy: "user_id, card_id" },
  review_log: { def: reviewLog, orderBy: "id" },
  question_state: { def: questionState, orderBy: "user_id, question_id" },
  test_attempts: { def: testAttempts, orderBy: "id" },
  settings: { def: settings, orderBy: "user_id, key" },
  card_flags: { def: cardFlags, orderBy: "id" },
  day_flags: { def: dayFlags, orderBy: "user_id, study_day" },
  push_subscriptions: { def: pushSubscriptions, orderBy: "id" },
  notification_log: { def: notificationLog, orderBy: "user_id, kind, study_day" },
};

const COLUMNS: Record<string, Set<string>> = Object.fromEntries(
  PROGRESS_TABLES.map((t) => [t, new Set(getTableConfig(TABLES[t].def).columns.map((c) => c.name))]),
);

function isProgressTable(name: string): name is ProgressTable {
  return Object.hasOwn(TABLES, name);
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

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

function toSqlValue(v: unknown, where: string): SqlValue {
  if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  throw new Error(`unsupported value at ${where}: ${typeof v}`);
}

/**
 * Backup → `INSERT OR REPLACE` statements, users first. Meant for an EMPTY
 * migrated DB: on a populated one, REPLACE on a UNIQUE column (email,
 * client_review_id, endpoint, …) can silently delete a different row.
 * Table and column names are checked against the schema before use.
 */
export function toRestoreSql(file: BackupFile): string[] {
  if (!isPlainObject(file) || (file as { version?: unknown }).version !== 1) {
    throw new Error(`unsupported backup version: ${String(isPlainObject(file) ? file.version : file)}`);
  }
  if (!isPlainObject(file.tables)) throw new Error("backup file has no tables object");
  for (const name of Object.keys(file.tables)) {
    if (!isProgressTable(name)) throw new Error(`unknown table in backup: ${JSON.stringify(name)}`);
  }

  const out: string[] = [];
  // PROGRESS_TABLES starts with users; there are no FOREIGN KEYs between progress tables.
  for (const t of PROGRESS_TABLES) {
    const rows = file.tables[t];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) throw new Error(`table ${t} is not an array`);
    rows.forEach((row: unknown, i) => {
      if (!isPlainObject(row)) throw new Error(`${t}[${i}] is not an object`);
      out.push(restoreStatement(t, row, `${t}[${i}]`));
    });
  }
  return out;
}

/** One `INSERT OR REPLACE` for `row`; validates columns/values and the 90 KB limit. `what` labels errors. */
function restoreStatement(t: ProgressTable, row: Record<string, unknown>, what: string): string {
  const cols = Object.keys(row);
  if (cols.length === 0) throw new Error(`${what} has no columns`);
  for (const c of cols) {
    if (!COLUMNS[t]!.has(c)) throw new Error(`unknown column in backup: ${t}.${JSON.stringify(c)}`);
  }
  const values = cols.map((c) => sqlLiteral(toSqlValue(row[c], `${what}.${c}`)));
  const sql = `INSERT OR REPLACE INTO ${t} (${cols.join(", ")}) VALUES (${values.join(", ")})`;
  return assertStatementSize(sql, what, "row too large to restore in one statement");
}
