import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadBackup, parseRestoreArgs, progressRowCountSql } from "../../scripts/lib/restore";
import { PROGRESS_TABLES } from "../../src/worker/db/schema";

describe("parseRestoreArgs", () => {
  it("defaults to --local", () => {
    expect(parseRestoreArgs(["b.json"])).toEqual({ source: "b.json", target: "--local", force: false });
  });

  it("--remote requires --yes", () => {
    expect(() => parseRestoreArgs(["b.json", "--remote"])).toThrow(/--remote.*--yes/s);
    expect(parseRestoreArgs(["dir", "--remote", "--yes"])).toEqual({ source: "dir", target: "--remote", force: false });
    expect(parseRestoreArgs(["dir", "--remote", "--yes", "--force"])).toMatchObject({ force: true });
  });

  it("rejects unknown flags, two sources, or both targets", () => {
    expect(() => parseRestoreArgs(["a", "--nope"])).toThrow(/usage/);
    expect(() => parseRestoreArgs(["a", "b"])).toThrow(/usage/);
    expect(() => parseRestoreArgs([])).toThrow(/usage/);
    expect(() => parseRestoreArgs(["a", "--local", "--remote", "--yes"])).toThrow(/usage/);
  });
});

describe("loadBackup", () => {
  const file = (tables: Record<string, unknown[]>, createdAt = "2026-12-12T18:00:00.000Z") =>
    JSON.stringify({ version: 1, createdAt, tables });

  it("reads a legacy single-file backup", async () => {
    const dir = await mkdtemp(join(tmpdir(), "restore-"));
    await writeFile(join(dir, "b.json"), file({ users: [{ id: 1 }] }));
    const b = await loadBackup(join(dir, "b.json"));
    expect(b.tables.users).toEqual([{ id: 1 }]);
  });

  it("merges a directory of per-table files (ignoring latest.json)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "restore-"));
    for (const t of PROGRESS_TABLES) await writeFile(join(dir, `${t}.json`), file({ [t]: t === "users" ? [{ id: 7 }] : [] }));
    await writeFile(join(dir, "latest.json"), JSON.stringify({ studyDay: "2026-12-13" }));
    const b = await loadBackup(dir);
    expect(Object.keys(b.tables).sort()).toEqual([...PROGRESS_TABLES].sort());
    expect(b.tables.users).toEqual([{ id: 7 }]);
  });

  it("refuses a directory with missing tables", async () => {
    const dir = await mkdtemp(join(tmpdir(), "restore-"));
    await writeFile(join(dir, "users.json"), file({ users: [] }));
    await expect(loadBackup(dir)).rejects.toThrow(/missing.*card_state/s);
  });
});

it("progressRowCountSql sums every progress table", () => {
  const sql = progressRowCountSql();
  for (const t of PROGRESS_TABLES) expect(sql).toContain(`(SELECT COUNT(*) FROM ${t})`);
  expect(sql).toMatch(/AS n$/);
});
