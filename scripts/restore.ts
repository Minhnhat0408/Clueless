// npm run restore -- <backup-dir | backup.json> [--local | --remote --yes [--force]]
//   Turns an R2 progress backup into dist-content/restore.sql and runs it with `wrangler d1 execute clueless`.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { toRestoreSql } from "../src/worker/db/restore-sql";
import { fetchCommand, loadBackup, parseRestoreArgs, progressRowCountSql, USAGE } from "./lib/restore";

const ROOT = resolve(import.meta.dirname, "..");
const OUT_DIR = join(ROOT, "dist-content");

const HELP = `${USAGE}

Restores the progress tables (users, card_state, review_log, ...) from a backup
written by the weekly cron (R2 bucket clueless-backup):
  backups/<YYYY-MM-DD>/<table>.json   one file per table (current layout) → pass the directory
  backups/<YYYY-MM-DD>.json           one file for all tables (older layout) → pass the file
  backups/latest.json                 which study day the last good backup is

  --local    (default) the local D1 used by \`npm run dev\`
  --remote   the production D1; requires --yes. Refuses unless its progress
             tables are all empty; --force skips that check (rows can be lost).

Prefer D1 Time Travel for the production DB (npx wrangler d1 time-travel restore
clueless --timestamp=<ISO>): it restores everything to a minute. Use this script
when Time Travel's window has passed or the DB was recreated.

The target must be an EMPTY, migrated database (db:migrate:local|remote first,
then optionally seed content). Statements are INSERT OR REPLACE: on a database that
already has progress rows, a UNIQUE clash (email, client_review_id, endpoint, ...)
silently replaces a different row. Content tables are not in the backup.

Download one day's backup (all tables) into ./backup-<YYYY-MM-DD>/:
  ${fetchCommand()}
then: npm run restore -- backup-<YYYY-MM-DD> --remote --yes
`;

/** Total progress rows in the remote DB (wrangler d1 execute --json). */
function remoteProgressRows(): number {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "clueless", "--remote", "--json", "--command", progressRowCountSql()], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  const parsed = JSON.parse(out.slice(out.indexOf("["))) as { results?: { n?: unknown }[] }[];
  const n = Number(parsed[0]?.results?.[0]?.n);
  if (!Number.isFinite(n)) throw new Error(`could not read the remote row count from: ${out.slice(0, 200)}`);
  return n;
}

async function main(args: string[]) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(HELP);
    return;
  }
  let opts;
  try {
    opts = parseRestoreArgs(args);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(2);
  }

  const file = await loadBackup(opts.source);
  const stmts = toRestoreSql(file);
  await mkdir(OUT_DIR, { recursive: true });
  const out = join(OUT_DIR, "restore.sql");
  await writeFile(out, stmts.map((s) => `${s};\n`).join(""));
  const counts = Object.entries(file.tables)
    .map(([t, rows]) => `${t}=${rows.length}`)
    .join(" ");
  console.log(`wrote ${out} (${stmts.length} statements; backup ${file.createdAt}; ${counts})`);

  if (opts.target === "--remote") {
    const existing = remoteProgressRows();
    if (existing > 0 && !opts.force) {
      console.error(
        `refusing: the remote DB already has ${existing} progress rows. Restore needs empty progress tables ` +
          "(try D1 Time Travel first). Re-run with --force to restore over them anyway.",
      );
      process.exit(1);
    }
    console.warn(
      `\n!!! Restoring into the REMOTE (production) D1 database \`clueless\` (${existing} existing progress rows).\n`,
    );
  }
  const r = spawnSync("npx", ["wrangler", "d1", "execute", "clueless", opts.target, "--file", out], {
    cwd: ROOT,
    stdio: "inherit",
  });
  process.exit(r.status ?? 1);
}

main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
