// npm run restore -- <backup.json> [--local|--remote]
//   Turns an R2 progress backup (backups/<studyDay>.json) into
//   dist-content/restore.sql and runs it with `wrangler d1 execute clueless`.
import { spawnSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type BackupFile, toRestoreSql } from "../src/worker/services/backup";

const ROOT = resolve(import.meta.dirname, "..");
const OUT_DIR = join(ROOT, "dist-content");

const HELP = `usage: npm run restore -- <backup.json> [--local|--remote]

Restores the progress tables (users, card_state, review_log, ...) from a backup
written by the weekly cron (R2 bucket clueless-backup, key backups/<YYYY-MM-DD>.json).

  --local    (default) the local D1 used by \`npm run dev\`
  --remote   the production D1

The target must be an EMPTY, migrated database (run db:migrate:local|remote first,
then optionally seed content). Statements are INSERT OR REPLACE: on a database that
already has progress rows, a UNIQUE clash (email, client_review_id, endpoint, ...)
silently replaces a different row. Content tables are not in the backup.

Get a backup with:
  npx wrangler r2 object get clueless-backup/backups/<YYYY-MM-DD>.json --remote --file backup.json
`;

async function main(args: string[]) {
  if (args.includes("--help") || args.includes("-h")) {
    console.log(HELP);
    return;
  }
  const remote = args.includes("--remote");
  const local = args.includes("--local");
  const files = args.filter((a) => !a.startsWith("--"));
  const unknown = args.filter((a) => a.startsWith("--") && a !== "--remote" && a !== "--local");
  if (files.length !== 1 || unknown.length || (remote && local)) {
    console.error(HELP);
    process.exit(2);
  }

  const file = JSON.parse(await readFile(resolve(files[0]!), "utf8")) as BackupFile;
  const stmts = toRestoreSql(file);
  await mkdir(OUT_DIR, { recursive: true });
  const out = join(OUT_DIR, "restore.sql");
  await writeFile(out, stmts.map((s) => `${s};\n`).join(""));
  const counts = Object.entries(file.tables)
    .map(([t, rows]) => `${t}=${rows.length}`)
    .join(" ");
  console.log(`wrote ${out} (${stmts.length} statements; backup ${file.createdAt}; ${counts})`);

  const target = remote ? "--remote" : "--local";
  if (remote) {
    console.warn(
      "\n!!! WARNING: restoring into the REMOTE (production) D1 database `clueless`.\n" +
        "!!! It must be empty and migrated — existing progress rows can be overwritten.\n",
    );
  }
  const r = spawnSync("npx", ["wrangler", "d1", "execute", "clueless", target, "--file", out], {
    cwd: ROOT,
    stdio: "inherit",
  });
  process.exit(r.status ?? 1);
}

main(process.argv.slice(2)).catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
