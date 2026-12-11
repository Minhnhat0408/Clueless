import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PROGRESS_TABLES } from "../../src/worker/db/schema";
import {
  type BackupFile,
  type LatestBackup,
  mergeBackupFiles,
  runBackup,
  toRestoreSql,
} from "../../src/worker/services/backup";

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

/** Every per-table object of one study day's backup, merged into one BackupFile (what scripts/restore does). */
async function readDay(day: string): Promise<BackupFile> {
  const keys = (await backupKeys()).filter((k) => k.startsWith(`backups/${day}/`));
  const files = await Promise.all(keys.map(async (k) => JSON.parse(await (await env.BACKUP.get(k))!.text()) as BackupFile));
  return mergeBackupFiles(files);
}

const SUNDAY_0500_JST = new Date("2026-12-12T20:00:00.000Z"); // study day 2026-12-13
const tableKeys = (day: string) => PROGRESS_TABLES.map((t) => `backups/${day}/${t}.json`).sort();

async function clearBackups() {
  const keys = await backupKeys();
  if (keys.length) await env.BACKUP.delete(keys);
}

describe("backup", () => {
  beforeEach(async () => {
    await clearProgress();
    await clearBackups();
  });

  it("runBackup → restore into an empty DB reproduces every progress table", async () => {
    await seedProgress();
    const before = await snapshot();
    expect(before.review_log).toHaveLength(2500);

    await runBackup(env, SUNDAY_0500_JST);
    // One object per progress table (+ latest.json), each a version-1 BackupFile holding just that table.
    expect((await backupKeys()).filter((k) => k !== "backups/latest.json")).toEqual(tableKeys("2026-12-13"));
    const users = JSON.parse(await (await env.BACKUP.get("backups/2026-12-13/users.json"))!.text()) as BackupFile;
    expect(users.version).toBe(1);
    expect(Object.keys(users.tables)).toEqual(["users"]);

    const file = await readDay("2026-12-13");
    expect(Object.keys(file.tables).sort()).toEqual([...PROGRESS_TABLES].sort());
    expect(file.tables.review_log).toHaveLength(2500);
    const stmts = toRestoreSql(file);
    expect(stmts[0]).toMatch(/^INSERT OR REPLACE INTO users /);

    await clearProgress();
    await applyRestore(stmts);
    expect(await snapshot()).toEqual(before);
  });

  it("pages across a page boundary (pageSize + 1 rows) and still round-trips", async () => {
    await seedProgress(); // 2,500 review_log rows; 2 users
    const before = await snapshot();
    await runBackup(env, SUNDAY_0500_JST, { pageSize: 2 });
    const tiny = await readDay("2026-12-13");
    expect(tiny.tables.users).toHaveLength(2);
    expect(tiny.tables.review_log).toHaveLength(2500);

    await runBackup(env, SUNDAY_0500_JST, { pageSize: 2499 }); // review_log = pageSize + 1
    const small = await readDay("2026-12-13");
    expect(small.tables.review_log).toEqual(tiny.tables.review_log);

    await clearProgress();
    await applyRestore(toRestoreSql(small));
    expect(await snapshot()).toEqual(before);
  });

  it("fails loudly (table + PK) on a row that could not be restored in one statement", async () => {
    await env.DB.prepare(
      "INSERT INTO topic_progress (user_id, topic_id, pre_answers_json) VALUES (1, 'huge-topic', ?)",
    )
      .bind(JSON.stringify(["x".repeat(95_000)]))
      .run();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(runBackup(env, SUNDAY_0500_JST)).rejects.toThrow(/topic_progress.*user_id=1.*topic_id=huge-topic.*bytes/s);
    } finally {
      spy.mockRestore();
    }
  });

  it("the size check is an upper bound: quotes (doubled in SQL) count, a row just under the limit passes", async () => {
    // 45,000 single quotes → 90,002 bytes as a SQL literal: must be refused even though its JSON is ~45 KB.
    await env.DB.prepare("INSERT INTO settings (user_id, key, value_json) VALUES (1, 'quotes', ?)").bind("'".repeat(45_000)).run();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(runBackup(env, SUNDAY_0500_JST)).rejects.toThrow(/settings.*key=quotes.*bytes/s);
    } finally {
      spy.mockRestore();
    }
    await env.DB.prepare("UPDATE settings SET value_json = ? WHERE key = 'quotes'").bind("x".repeat(80_000)).run();
    await runBackup(env, SUNDAY_0500_JST);
    expect(toRestoreSql(await readDay("2026-12-13"))).toHaveLength(1);
  });

  it("runBackup logs and rethrows on failure, leaving earlier backups and latest.json untouched", async () => {
    await env.BACKUP.put("backups/2026-10-01/users.json", "{}");
    await env.BACKUP.put("backups/latest.json", '{"studyDay":"2026-10-01"}');
    await env.DB.prepare(
      "INSERT INTO topic_progress (user_id, topic_id, pre_answers_json) VALUES (1, 'huge-topic', ?)",
    )
      .bind("x".repeat(95_000))
      .run();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(runBackup(env, SUNDAY_0500_JST)).rejects.toThrow(/bytes/);
      expect(spy).toHaveBeenCalledWith("backup failed", expect.any(Error));
    } finally {
      spy.mockRestore();
    }
    // The objects this run had already written (users.json) are removed again.
    expect(await backupKeys()).toEqual(["backups/2026-10-01/users.json", "backups/latest.json"]);
    expect(await (await env.BACKUP.get("backups/latest.json"))!.text()).toBe('{"studyDay":"2026-10-01"}');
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

  it("a failed same-day rerun also drops latest.json (it would name a partly deleted day)", async () => {
    await env.DB.prepare("INSERT INTO users (id, email, created_at) VALUES (1, 'me@example.com', '2026-12-01T00:00:00.000Z')").run();
    await runBackup(env, SUNDAY_0500_JST);
    expect(await backupKeys()).toContain("backups/latest.json");
    await env.DB.prepare("INSERT INTO topic_progress (user_id, topic_id, pre_answers_json) VALUES (1, 'huge-topic', ?)")
      .bind("x".repeat(95_000))
      .run();
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(runBackup(env, new Date("2026-12-13T10:00:00.000Z"))).rejects.toThrow(/bytes/);
    } finally {
      spy.mockRestore();
    }
    expect(await backupKeys()).not.toContain("backups/latest.json");
  });

  it("keeps the newest 8 study days (per-table prefixes and legacy single files), never latest.json", async () => {
    const days = Array.from({ length: 10 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
    for (const d of days.slice(0, 5)) await env.BACKUP.put(`backups/${d}.json`, "{}"); // legacy layout
    for (const d of days.slice(5)) {
      await env.BACKUP.put(`backups/${d}/users.json`, "{}");
      await env.BACKUP.put(`backups/${d}/card_state.json`, "{}");
    }
    await env.BACKUP.put("backups/notes.txt", "not ours");
    await seedProgress();

    const res = await runBackup(env, SUNDAY_0500_JST);
    expect(res.day).toBe("2026-12-13");
    expect(res.keys).toEqual(tableKeys("2026-12-13"));

    // 11 days in total → the 3 oldest (10-01..10-03) go.
    expect(res.deleted.sort()).toEqual(["backups/2026-10-01.json", "backups/2026-10-02.json", "backups/2026-10-03.json"]);
    const keys = await backupKeys();
    expect(keys).toContain("backups/2026-10-04.json");
    expect(keys).toContain("backups/2026-10-06/users.json");
    expect(keys).toContain("backups/notes.txt");
    expect(keys).toContain("backups/latest.json");

    const latest = JSON.parse(await (await env.BACKUP.get("backups/latest.json"))!.text()) as LatestBackup;
    expect(latest).toMatchObject({ studyDay: "2026-12-13", rows: expect.any(Number) });
    expect(latest.tables.review_log).toBe(2500);
    expect(latest.tables.users).toBe(2);
    expect(latest.rows).toBe(Object.values(latest.tables).reduce((a, b) => a + b, 0));
  });

  it("a second run on the same study day overwrites that day's objects", async () => {
    await env.DB.prepare(
      "INSERT INTO users (id, email, created_at) VALUES (1, 'me@example.com', '2026-12-01T00:00:00.000Z')",
    ).run();
    await runBackup(env, SUNDAY_0500_JST);
    await env.DB.prepare(
      "INSERT INTO users (id, email, created_at) VALUES (2, 'you@example.com', '2026-12-01T00:00:00.000Z')",
    ).run();
    await runBackup(env, new Date("2026-12-13T10:00:00.000Z"));

    expect((await backupKeys()).filter((k) => k !== "backups/latest.json")).toEqual(tableKeys("2026-12-13"));
    expect((await readDay("2026-12-13")).tables.users).toHaveLength(2);
  });

  it("mergeBackupFiles refuses the same table twice", () => {
    const f = (t: string): BackupFile => ({ version: 1, createdAt: "x", tables: { [t]: [] } });
    expect(Object.keys(mergeBackupFiles([f("users"), f("settings")]).tables)).toEqual(["users", "settings"]);
    expect(() => mergeBackupFiles([f("users"), f("users")])).toThrow(/users.*twice/);
  });
});
