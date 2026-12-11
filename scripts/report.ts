// npm run report -- [--local|--remote] [--user <email>]
// Gathers weakness data from D1 (scripts/report-queries.sql via `wrangler d1 execute --json`) and writes
// reports/latest.md for Claude to read before authoring a content batch (FR12). Default: --local, lowest user id.
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { addDays, studyDay } from "../src/core/day";
import { masteryFromAttempts, scoresByTopic } from "../src/core/mastery";
import { lapsesFromFsrsJson, renderReport, reviewStats, type ReportData } from "../src/core/report";

const run = promisify(execFile);
const ROOT = resolve(import.meta.dirname, "..");
const DB_NAME = "clueless";
const WINDOW_DAYS = 30;
// Strict on purpose: the email is the only user input and is inlined into SQL (wrangler has no bind flag).
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;

type Row = Record<string, unknown>;
type Target = "--local" | "--remote";

function parseArgs(argv: string[]): { target: Target; email: string | null } {
  let target: Target = "--local";
  let email: string | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--local" || a === "--remote") target = a;
    else if (a === "--user") {
      email = argv[++i] ?? "";
      if (!EMAIL_RE.test(email)) throw new Error(`--user expects a valid email, got "${email}"`);
    } else throw new Error(`unknown argument "${a}" (usage: npm run report -- [--local|--remote] [--user <email>])`);
  }
  return { target, email };
}

async function d1(target: Target, sql: string): Promise<Row[]> {
  const { stdout } = await run(
    "npx",
    ["wrangler", "d1", "execute", DB_NAME, target, "--json", "--command", sql.replace(/\s+/g, " ").trim()],
    { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 },
  );
  const start = stdout.indexOf("[");
  const parsed = JSON.parse(start < 0 ? stdout : stdout.slice(start)) as { results?: Row[] }[];
  return parsed.flatMap((r) => r.results ?? []);
}

/** `-- name: key` blocks of report-queries.sql, comments stripped. */
async function loadQueries(): Promise<Record<string, string>> {
  const text = await readFile(join(ROOT, "scripts", "report-queries.sql"), "utf8");
  const queries: Record<string, string> = {};
  for (const block of text.split(/^-- name: /m).slice(1)) {
    const [name, ...rest] = block.split("\n");
    queries[name!.trim()] = rest.filter((l) => !l.trimStart().startsWith("--")).join("\n").trim();
  }
  return queries;
}

const bind = (sql: string, userId: number, since: string): string => {
  if (!Number.isInteger(userId) || !/^\d{4}-\d{2}-\d{2}$/.test(since)) throw new Error("bad bind values");
  return sql.replaceAll(":user_id", String(userId)).replaceAll(":since", `'${since}'`);
};

/** Newest R2 backup from backups/latest.json (remote only; the local dev R2 has no cron backups). */
async function newestBackup(target: Target): Promise<ReportData["backup"]> {
  if (target === "--local") return "unknown (local DB; run with --remote for the production backups)";
  try {
    const { stdout } = await run(
      "npx",
      ["wrangler", "r2", "object", "get", "clueless-backup/backups/latest.json", "--remote", "--pipe"],
      { cwd: ROOT, maxBuffer: 1024 * 1024 },
    );
    const latest = JSON.parse(stdout.slice(stdout.indexOf("{"))) as { studyDay?: unknown; createdAt?: unknown; rows?: unknown };
    if (typeof latest.studyDay !== "string") return "unknown (latest.json unreadable)";
    return { studyDay: latest.studyDay, createdAt: String(latest.createdAt), rows: Number(latest.rows) };
  } catch {
    return "unknown (no backups/latest.json yet, or R2 not reachable)";
  }
}

async function resolveUser(target: Target, email: string | null): Promise<{ id: number; email: string }> {
  const sql = email
    ? `SELECT id, email FROM users WHERE email = '${email.replaceAll("'", "''")}'`
    : "SELECT id, email FROM users ORDER BY id LIMIT 1";
  const [u] = await d1(target, sql);
  if (!u) throw new Error(email ? `no user with email ${email}` : "no users yet (sign in once first)");
  return { id: Number(u.id), email: String(u.email) };
}

async function main() {
  const { target, email } = parseArgs(process.argv.slice(2));
  const now = new Date();
  const since = addDays(studyDay(now), -(WINDOW_DAYS - 1));
  const queries = await loadQueries();
  const user = await resolveUser(target, email);
  const q = async (name: string) => {
    const sql = queries[name];
    if (!sql) throw new Error(`missing query ${name}`);
    return d1(target, bind(sql, user.id, since));
  };

  // Sequential: parallel wrangler processes contend for the local sqlite file.
  const topicRows = await q("topics");
  const attemptRows = await q("attempts");
  const flagRows = await q("flags");
  const leechRows = await q("leeches");
  const noteRows = await q("grading_notes");
  const runwayRows = await q("runway");
  const reviewRows = await q("reviews");
  const backup = await newestBackup(target);

  const scores = scoresByTopic(attemptRows.map((r) => ({ topicId: String(r.topic_id), score: Number(r.score) })));
  const data: ReportData = {
    generatedAt: now.toISOString(),
    user: `${user.email} (${target.slice(2)} DB)`,
    topics: topicRows.map((t) => ({
      id: String(t.id),
      title: String(t.title),
      domain: String(t.domain),
      ...masteryFromAttempts(scores.get(String(t.id)) ?? []),
    })),
    flags: flagRows.map((f) => ({
      cardId: String(f.card_id),
      front: String(f.front),
      reason: String(f.reason),
      createdAt: String(f.created_at),
    })),
    leeches: leechRows.map((l) => ({
      cardId: String(l.card_id),
      front: String(l.front),
      lapses: lapsesFromFsrsJson(String(l.fsrs_json)),
    })),
    gradingNotes: noteRows.map((n) => ({
      questionId: String(n.question_id),
      prompt: String(n.prompt),
      score: Number(n.score),
      note: n.note === null ? null : String(n.note),
      day: String(n.day),
    })),
    runway: runwayRows.map((r) => ({ trackId: String(r.track_id), remainingTopics: Number(r.remaining_topics) })),
    backup,
    ...reviewStats(
      reviewRows.map((r) => ({ rating: Number(r.rating), revlogJson: r.revlog_json === null ? null : String(r.revlog_json) })),
    ),
  };

  const outDir = join(ROOT, "reports");
  await mkdir(outDir, { recursive: true });
  const out = join(outDir, "latest.md");
  await writeFile(out, renderReport(data));
  console.log(`report written: ${out} (${target.slice(2)} DB, user ${user.email})`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
