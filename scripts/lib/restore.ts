// Pure / fs helpers for scripts/restore.ts (unit-tested in test/core/restore-cli.test.ts).
import { readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type BackupFile, mergeBackupFiles } from "../../src/worker/db/restore-sql";
import { PROGRESS_TABLES } from "../../src/worker/db/schema";

export const USAGE = "usage: npm run restore -- <backup-dir | backup.json> [--local | --remote --yes [--force]]";

export interface RestoreArgs {
  source: string;
  target: "--local" | "--remote";
  /** Restore into a remote DB whose progress tables are not empty. */
  force: boolean;
}

const FLAGS = new Set(["--local", "--remote", "--yes", "--force"]);

export function parseRestoreArgs(args: string[]): RestoreArgs {
  const sources = args.filter((a) => !a.startsWith("--"));
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  if (sources.length !== 1 || [...flags].some((f) => !FLAGS.has(f)) || (flags.has("--local") && flags.has("--remote"))) {
    throw new Error(USAGE);
  }
  const remote = flags.has("--remote");
  if (remote && !flags.has("--yes")) {
    throw new Error("--remote writes the PRODUCTION database: add --yes to confirm (see npm run restore -- --help).");
  }
  return { source: sources[0]!, target: remote ? "--remote" : "--local", force: flags.has("--force") };
}

/**
 * A backup from either a legacy single file (`backups/<day>.json`, all tables) or a directory holding one
 * study day's per-table files (`<table>.json`, as `backups/<day>/` in R2). A directory must hold every
 * progress table; `latest.json` and other non-table files are ignored.
 */
export async function loadBackup(source: string): Promise<BackupFile> {
  const path = resolve(source);
  if (!(await stat(path)).isDirectory()) return JSON.parse(await readFile(path, "utf8")) as BackupFile;

  const tableFiles = new Set<string>(PROGRESS_TABLES.map((t) => `${t}.json`));
  const names = (await readdir(path)).filter((n) => tableFiles.has(n)).sort();
  const missing = PROGRESS_TABLES.filter((t) => !names.includes(`${t}.json`));
  if (missing.length > 0) throw new Error(`backup directory ${source} is missing tables: ${missing.join(", ")}`);
  const files = await Promise.all(names.map(async (n) => JSON.parse(await readFile(join(path, n), "utf8")) as BackupFile));
  return mergeBackupFiles(files);
}

/** One `n` = total rows across the progress tables (for the "target must be empty" pre-check). */
export function progressRowCountSql(): string {
  return `SELECT ${PROGRESS_TABLES.map((t) => `(SELECT COUNT(*) FROM ${t})`).join(" + ")} AS n`;
}

/** Shell loop that downloads one study day's per-table backup from R2 into ./backup-<day>/. */
export function fetchCommand(day = "<YYYY-MM-DD>"): string {
  return (
    `mkdir -p backup-${day} && for t in ${PROGRESS_TABLES.join(" ")}; do\n` +
    `    npx wrangler r2 object get "clueless-backup/backups/${day}/$t.json" --remote --file "backup-${day}/$t.json"\n` +
    `  done`
  );
}
