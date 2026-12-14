import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/** Vietnamese-only letters (the brief's grep), matched case-insensitively. */
const VIETNAMESE = /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệịọỏốồổỗộớờởỡợụủứừửữự]/i;

/**
 * The only Vietnamese allowed in src/: the grading parser's legacy keys. Answers pasted back from
 * Claude before the English UI still end in `SCORE: n/3 · thiếu: … | không`, so the parser keeps
 * accepting them. Entries are [file, exact substring of the allowed line].
 */
const ALLOWED: [string, string][] = [["src/core/grading.ts", 'LEGACY_KEYS = { missing: "thiếu", none: "không" }']];

const ROOT = join(import.meta.dirname, "..", "..");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

describe("UI language", () => {
  it("src/ (plus index.html and the PWA manifest) contains no Vietnamese text", () => {
    const files = [...walk(join(ROOT, "src")), join(ROOT, "index.html"), join(ROOT, "vite.config.ts")];
    const hits: string[] = [];
    for (const file of files) {
      const rel = relative(ROOT, file).split("\\").join("/");
      readFileSync(file, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (!VIETNAMESE.test(line)) return;
          if (ALLOWED.some(([f, s]) => f === rel && line.includes(s))) return;
          hits.push(`${rel}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });
});
