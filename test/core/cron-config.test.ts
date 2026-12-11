import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CRON_JOBS } from "../../src/worker/cron-jobs";

/** Strips // and /* *\/ comments outside JSON strings (wrangler.jsonc has "/api/*" inside a string). */
function stripJsonComments(text: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      out += ch;
      if (ch === "\\") out += text[++i] ?? "";
      else if (ch === '"') inString = false;
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (ch === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2) + 1;
      if (i === 0) throw new Error("unterminated block comment");
    } else out += ch;
  }
  return out.replace(/,(\s*[}\]])/g, "$1"); // trailing commas
}

const config = JSON.parse(stripJsonComments(readFileSync(join(import.meta.dirname, "../../wrangler.jsonc"), "utf8"))) as {
  triggers?: { crons?: string[] };
  vars?: Record<string, string>;
  preview_urls?: boolean;
};

describe("wrangler.jsonc ↔ CRON_JOBS", () => {
  it("the comment stripper keeps comment-like text inside strings", () => {
    expect(JSON.parse(stripJsonComments('{ "a": "/api/*", // x\n "b": "//y" /* z */ }'))).toEqual({ a: "/api/*", b: "//y" });
  });

  it("every trigger has a job and every job has a trigger", () => {
    const crons = config.triggers?.crons ?? [];
    expect(crons.length).toBeGreaterThan(0);
    expect([...crons].sort()).toEqual([...CRON_JOBS.keys()].sort());
  });

  it("weekdays are named, never numbered (Cloudflare cron: 1 = Sunday … 7 = Saturday)", () => {
    for (const cron of CRON_JOBS.keys()) {
      const dow = cron.trim().split(/\s+/)[4]!;
      expect(dow, cron).not.toMatch(/\d/);
    }
  });

  it("morning/evening run Mon–Fri, backup Saturday 18:00 UTC (= Sunday 03:00 JST)", () => {
    expect(Object.fromEntries(CRON_JOBS)).toEqual({
      "0 0 * * mon-fri": "morning",
      "0 12 * * mon-fri": "evening",
      "0 18 * * sat": "backup",
    });
  });
});

describe("wrangler.jsonc deploy settings", () => {
  it("declares the plain-text vars (placeholders until filled at deploy) and no secrets", () => {
    expect(Object.keys(config.vars ?? {}).sort()).toEqual(["ACCESS_TEAM", "VAPID_PUBLIC_KEY"]);
    for (const secret of ["ACCESS_AUD", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"]) expect(config.vars).not.toHaveProperty(secret);
  });

  it("turns off preview URLs (they would bypass the workers.dev Access policy)", () => {
    expect(config.preview_urls).toBe(false);
  });
});
