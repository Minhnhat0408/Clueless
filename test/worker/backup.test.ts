import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PROGRESS_TABLES } from "../../src/worker/db/schema";
import { type BackupFile, exportProgress, runBackup, toRestoreSql } from "../../src/worker/services/backup";

const PK: Record<(typeof PROGRESS_TABLES)[number], string> = {
  users: "id",
  topic_progress: "user_id, topic_id",
  card_state: "user_id, card_id",
  review_log: "id",
  question_state: "user_id, question_id",
  test_attempts: "id",
  settings: "user_id, key",
  card_flags: "id",
  day_flags: "user_id, study_day",
  push_subscriptions: "id",
  notification_log: "user_id, kind, study_day",
};

// Strings that would break naive escaping or a naive `;`-splitter of a .sql file.
const NASTY = "It's a \"test\"; DROP TABLE users; -- not a comment\nline2 /* x */ 日本語 tiếng Việt 🎴";

async function clearProgress() {
  await env.DB.batch(PROGRESS_TABLES.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
}

async function snapshot(): Promise<Record<string, unknown[]>> {
  const out: Record<string, unknown[]> = {};
  for (const t of PROGRESS_TABLES) {
    out[t] = (await env.DB.prepare(`SELECT * FROM ${t} ORDER BY ${PK[t]}`).all()).results;
  }
  return out;
}

async function applyRestore(stmts: string[]) {
  for (let i = 0; i < stmts.length; i += 200) {
    await env.DB.batch(stmts.slice(i, i + 200).map((s) => env.DB.prepare(s)));
  }
}

async function seedProgress() {
  const p = (sql: string, ...args: unknown[]) => env.DB.prepare(sql).bind(...args);
  await env.DB.batch([
    p("INSERT INTO users (id, email, created_at) VALUES (1, 'me@example.com', '2026-12-01T00:00:00.000Z')"),
    p("INSERT INTO users (id, email, created_at) VALUES (2, ?, '2026-12-02T00:00:00.000Z')", "o'brien+ü@example.com"),
    p(
      "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day, pre_answers_json) VALUES (1, 't1', '2026-12-01T01:00:00.000Z', NULL, NULL, ?)",
      JSON.stringify([NASTY, null]),
    ),
    p(
      "INSERT INTO topic_progress (user_id, topic_id, started_at, completed_at, completed_day, pre_answers_json) VALUES (1, 't2', NULL, '2026-12-02T01:00:00.000Z', '2026-12-02', NULL)",
    ),
    p(
      "INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day, suspended) VALUES (1, 'c1', ?, '2026-12-05T00:00:00.000Z', '2026-12-01', 0)",
      JSON.stringify({ due: "2026-12-05T00:00:00.000Z", stability: 3.14159, difficulty: 5.5 }),
    ),
    p(
      "INSERT INTO card_state (user_id, card_id, fsrs_json, due_at, introduced_day, suspended) VALUES (2, 'c''2', '{}', '2026-12-06T00:00:00.000Z', NULL, 1)",
    ),
    p(
      "INSERT INTO question_state (user_id, question_id, fsrs_json, due_at) VALUES (1, 'q1', '{\"a\":1}', '2026-12-07T00:00:00.000Z')",
    ),
    p(
      "INSERT INTO test_attempts (id, user_id, client_attempt_id, question_id, study_day, answered_at, user_answer, choice_index, score, grader, note) VALUES (5, 1, 'att-1', 'q1', '2026-12-03', '2026-12-03T00:00:00.000Z', ?, NULL, 2, 'claude', NULL)",
      NASTY,
    ),
    p(
      "INSERT INTO test_attempts (id, user_id, client_attempt_id, question_id, study_day, answered_at, user_answer, choice_index, score, grader, note) VALUES (9, 1, 'att-2', 'q2', '2026-12-03', '2026-12-03T00:01:00.000Z', NULL, 3, NULL, NULL, 'note')",
    ),
    p("INSERT INTO settings (user_id, key, value_json) VALUES (1, 'newCardsPerDay', '15')"),
    p("INSERT INTO settings (user_id, key, value_json) VALUES (1, 'motto', ?)", JSON.stringify(NASTY)),
    p(
      "INSERT INTO card_flags (id, user_id, card_id, reason, created_at, resolved_at) VALUES (3, 1, 'c1', ?, '2026-12-04T00:00:00.000Z', NULL)",
      NASTY,
    ),
    p("INSERT INTO day_flags (user_id, study_day, busy) VALUES (1, '2026-12-04', 1)"),
    p(
      "INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at, fail_count) VALUES (1, 1, 'https://push.example/abc?x=1&y=''2''', 'p256', 'authkey', '2026-12-01T00:00:00.000Z', 2)",
    ),
    p(
      "INSERT INTO notification_log (user_id, kind, study_day, sent_at) VALUES (1, 'morning', '2026-12-04', '2026-12-04T00:00:00.000Z')",
    ),
  ]);
  // > 1000 review_log rows so export paging crosses a page boundary.
  const reviews = Array.from({ length: 2500 }, (_, i) =>
    p(
      "INSERT INTO review_log (id, user_id, client_review_id, card_id, rating, reviewed_at, study_day, duration_ms, revlog_json) VALUES (?, 1, ?, 'c1', ?, '2026-12-03T00:00:00.000Z', '2026-12-03', ?, ?)",
      i + 1,
      `rev-${i}`,
      (i % 4) + 1,
      i % 7 === 0 ? null : i * 10,
      i % 3 === 0 ? null : JSON.stringify({ i, note: i === 1 ? NASTY : "ok" }),
    ),
  );
  for (let i = 0; i < reviews.length; i += 500) await env.DB.batch(reviews.slice(i, i + 500));
}

async function backupKeys(): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.BACKUP.list({ prefix: "backups/", cursor });
    keys.push(...page.objects.map((o) => o.key));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return keys.sort();
}

async function clearBackups() {
  const keys = await backupKeys();
  if (keys.length) await env.BACKUP.delete(keys);
}

describe("backup", () => {
  beforeEach(async () => {
    await clearProgress();
    await clearBackups();
  });

  it("export → restore into an empty DB reproduces every progress table", async () => {
    await seedProgress();
    const before = await snapshot();
    expect(before.review_log).toHaveLength(2500);

    const file = await exportProgress(env.DB);
    expect(file.version).toBe(1);
    expect(Object.keys(file.tables).sort()).toEqual([...PROGRESS_TABLES].sort());
    expect(file.tables.review_log).toHaveLength(2500);

    // Survive a JSON round trip, as it does through R2.
    const parsed = JSON.parse(JSON.stringify(file)) as BackupFile;
    const stmts = toRestoreSql(parsed);
    expect(stmts[0]).toMatch(/^INSERT OR REPLACE INTO users /);

    await clearProgress();
    await applyRestore(stmts);
    expect(await snapshot()).toEqual(before);
  });

  it("pages across a page boundary (pageSize + 1 rows) and still round-trips", async () => {
    await seedProgress(); // 2,500 review_log rows; 2 users
    const before = await snapshot();
    const file = await exportProgress(env.DB, { pageSize: 2 });
    expect(file.tables.users).toHaveLength(2);
    expect(file.tables.review_log).toHaveLength(2500);

    const small = await exportProgress(env.DB, { pageSize: 2499 }); // review_log = pageSize + 1
    expect(small.tables.review_log).toEqual(file.tables.review_log);

    await clearProgress();
    await applyRestore(toRestoreSql(small));
    expect(await snapshot()).toEqual(before);
  });

  it("export fails loudly (table + PK) on a row that could not be restored", async () => {
    await env.DB.prepare(
      "INSERT INTO topic_progress (user_id, topic_id, pre_answers_json) VALUES (1, 'huge-topic', ?)",
    )
      .bind(JSON.stringify(["x".repeat(95_000)]))
      .run();
    await expect(exportProgress(env.DB)).rejects.toThrow(/topic_progress.*user_id=1.*topic_id=huge-topic.*bytes/s);
  });

  it("runBackup logs and rethrows on failure without touching existing backups", async () => {
    await env.BACKUP.put("backups/2026-10-01.json", "{}");
    await env.DB.prepare(
      "INSERT INTO topic_progress (user_id, topic_id, pre_answers_json) VALUES (1, 'huge-topic', ?)",
    )
      .bind("x".repeat(95_000))
      .run();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(runBackup(env, new Date("2026-12-12T20:00:00.000Z"))).rejects.toThrow(/bytes/);
      expect(spy).toHaveBeenCalledWith("backup failed", expect.any(Error));
    } finally {
      spy.mockRestore();
    }
    expect(await backupKeys()).toEqual(["backups/2026-10-01.json"]);
  });

  it("rejects unknown tables, unknown columns, and other versions", () => {
    const base: BackupFile = { version: 1, createdAt: "2026-12-11T00:00:00.000Z", tables: {} };
    expect(() => toRestoreSql({ ...base, tables: { cards: [{ id: "x" }] } })).toThrow(/unknown table/);
    expect(() =>
      toRestoreSql({ ...base, tables: { "users; DROP TABLE users": [{ id: 1 }] } }),
    ).toThrow(/unknown table/);
    expect(() =>
      toRestoreSql({ ...base, tables: { users: [{ id: 1, "email) VALUES (1); --": "x" }] } }),
    ).toThrow(/unknown column/);
    expect(() => toRestoreSql({ ...base, version: 2 } as unknown as BackupFile)).toThrow(/version/);
    expect(() => toRestoreSql({ ...base, tables: { users: [{ id: 1, email: { a: 1 } }] } })).toThrow(/unsupported value/);
  });

  it("throws on a statement over the 90 KB limit", () => {
    const file: BackupFile = {
      version: 1,
      createdAt: "2026-12-11T00:00:00.000Z",
      tables: { settings: [{ user_id: 1, key: "big", value_json: "x".repeat(100_000) }] },
    };
    expect(() => toRestoreSql(file)).toThrow(/bytes/);
  });

  it("runBackup writes backups/<studyDay>.json and keeps only the newest 8", async () => {
    const old = Array.from({ length: 10 }, (_, i) => `backups/2026-10-${String(i + 1).padStart(2, "0")}.json`);
    for (const k of old) await env.BACKUP.put(k, "{}");
    await seedProgress();

    // 2026-12-12T20:00Z = 13th 05:00 JST → study day 2026-12-13.
    const res = await runBackup(env, new Date("2026-12-12T20:00:00.000Z"));
    expect(res.key).toBe("backups/2026-12-13.json");

    expect(await backupKeys()).toEqual([...old.slice(3), "backups/2026-12-13.json"]);

    const obj = await env.BACKUP.get("backups/2026-12-13.json");
    const body = (await obj!.json()) as BackupFile;
    expect(body.version).toBe(1);
    expect(body.tables.users).toHaveLength(2);
    expect(body.tables.review_log).toHaveLength(2500);
  });

  it("a second run on the same study day overwrites the same key", async () => {
    await env.DB.prepare(
      "INSERT INTO users (id, email, created_at) VALUES (1, 'me@example.com', '2026-12-01T00:00:00.000Z')",
    ).run();
    await runBackup(env, new Date("2026-12-12T20:00:00.000Z"));
    await env.DB.prepare(
      "INSERT INTO users (id, email, created_at) VALUES (2, 'you@example.com', '2026-12-01T00:00:00.000Z')",
    ).run();
    await runBackup(env, new Date("2026-12-13T10:00:00.000Z"));

    expect(await backupKeys()).toEqual(["backups/2026-12-13.json"]);
    const body = (await (await env.BACKUP.get("backups/2026-12-13.json"))!.json()) as BackupFile;
    expect(body.tables.users).toHaveLength(2);
  });
});
