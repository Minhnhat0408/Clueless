// Backup file format + restore SQL for the progress tables (FR11).
//
// Runtime-agnostic: no Workers (D1/R2) or node types, so both the worker cron
// (services/backup.ts) and scripts/restore.ts (tsx, node typecheck project) import it.
import { getTableConfig, type SQLiteTable } from "drizzle-orm/sqlite-core";
import { assertStatementSize, MAX_STATEMENT_BYTES, sqlLiteral, type SqlValue } from "../../content/sql";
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
} from "./schema";

export type ProgressTable = (typeof PROGRESS_TABLES)[number];

export type BackupFile = {
  version: 1;
  createdAt: string;
  /** Raw SQLite rows (snake_case column names), keyed by progress table name. */
  tables: Record<string, Record<string, unknown>[]>;
};

/**
 * Every progress table with its drizzle definition (→ column allowlist) and a
 * stable ORDER BY for LIMIT/OFFSET paging. A `Record` over PROGRESS_TABLES so a
 * new progress table without an entry here fails typecheck.
 */
export const TABLES: Record<ProgressTable, { def: SQLiteTable; orderBy: string }> = {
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

function toSqlValue(v: unknown, where: string): SqlValue {
  if (v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  throw new Error(`unsupported value at ${where}: ${typeof v}`);
}

/** Upper bound (bytes) of what an INSERT OR REPLACE adds around a row's values besides its column names. */
const STATEMENT_OVERHEAD = 200;
const encoder = new TextEncoder();

/**
 * Cheap upper bound of the restore statement for `row`, from its JSON serialization: every SQL literal is at
 * most as long as its JSON form except that `'` doubles, and the column names appear in both. Used by the
 * weekly backup instead of building every statement.
 */
export function restoreSizeBound(json: string): number {
  let quotes = 0;
  for (let i = json.indexOf("'"); i >= 0; i = json.indexOf("'", i + 1)) quotes++;
  // Fast path without encoding: UTF-8 needs at most 3 bytes per UTF-16 code unit, so a row whose
  // 3 × length bound is already under the limit needs no exact byte count (that is almost every row).
  const loose = json.length * 3 + quotes + STATEMENT_OVERHEAD;
  if (loose < MAX_STATEMENT_BYTES) return loose;
  return encoder.encode(json).length + quotes + STATEMENT_OVERHEAD;
}

/**
 * Several backup files (the weekly backup writes one per table: `backups/<day>/<table>.json`) → one.
 * A table may appear only once.
 */
export function mergeBackupFiles(files: BackupFile[]): BackupFile {
  const tables: BackupFile["tables"] = {};
  let createdAt = "";
  for (const f of files) {
    if (!isPlainObject(f) || f.version !== 1 || !isPlainObject(f.tables)) {
      throw new Error(`unsupported backup file (version ${String(isPlainObject(f) ? f.version : f)})`);
    }
    for (const [t, rows] of Object.entries(f.tables)) {
      if (Object.hasOwn(tables, t)) throw new Error(`table ${t} appears twice in the backup files`);
      tables[t] = rows;
    }
    if (typeof f.createdAt === "string" && f.createdAt > createdAt) createdAt = f.createdAt;
  }
  return { version: 1, createdAt, tables };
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
export function restoreStatement(t: ProgressTable, row: Record<string, unknown>, what: string): string {
  const cols = Object.keys(row);
  if (cols.length === 0) throw new Error(`${what} has no columns`);
  for (const c of cols) {
    if (!COLUMNS[t]!.has(c)) throw new Error(`unknown column in backup: ${t}.${JSON.stringify(c)}`);
  }
  const values = cols.map((c) => sqlLiteral(toSqlValue(row[c], `${what}.${c}`)));
  const sql = `INSERT OR REPLACE INTO ${t} (${cols.join(", ")}) VALUES (${values.join(", ")})`;
  return assertStatementSize(sql, what, "row too large to restore in one statement");
}
