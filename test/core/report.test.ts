import { describe, expect, it } from "vitest";
import { lapsesFromFsrsJson, renderReport, reviewStats, type ReportData } from "../../src/core/report";

const base = (over: Partial<ReportData> = {}): ReportData => ({
  generatedAt: "2026-12-11T03:00:00.000Z",
  user: "me@example.com",
  topics: [],
  flags: [],
  leeches: [],
  gradingNotes: [],
  runway: [],
  reviews30d: 0,
  retention30d: null,
  backup: null,
  ...over,
});

const topic = (id: string, accuracy: number | null, attempts = 3) => ({
  id,
  title: `Title ${id}`,
  domain: "Backend",
  accuracy,
  attempts,
});

/** Slice of the markdown belonging to one `## ` section. */
const section = (md: string, heading: string): string => {
  const start = md.indexOf(`## ${heading}`);
  if (start < 0) throw new Error(`missing section ${heading}`);
  const rest = md.slice(start + 3);
  const next = rest.search(/^## /m);
  return next < 0 ? md.slice(start) : md.slice(start, start + 3 + next);
};

describe("renderReport", () => {
  it("has all five sections and prints _none_ when empty", () => {
    const md = renderReport(base());
    for (const h of ["Weakest topics", "Flagged cards", "Leeches", "Grading notes (last 30 days)", "Runway"]) {
      expect(section(md, h)).toContain("_none_");
    }
    expect(md.startsWith("# ")).toBe(true);
    expect(md).toContain("me@example.com");
  });

  it("backup section: newest backup study day, or unknown", () => {
    expect(section(renderReport(base()), "Backup")).toContain("unknown");
    const md = renderReport(
      base({ backup: { studyDay: "2026-12-13", createdAt: "2026-12-12T18:00:03.000Z", rows: 2512 } }),
    );
    expect(section(md, "Backup")).toContain("2026-12-13");
    expect(section(md, "Backup")).toContain("2512 rows");
    expect(renderReport(base({ backup: "unknown (local DB: backups live in the remote R2 bucket)" }))).toContain(
      "unknown (local DB",
    );
  });

  it("weakest topics: ascending accuracy, untested excluded, max 10", () => {
    const topics = [
      topic("t90", 0.9),
      topic("tNone", null, 0),
      ...Array.from({ length: 12 }, (_, i) => topic(`w${String(i).padStart(2, "0")}`, i / 20)),
    ];
    const s = section(renderReport(base({ topics })), "Weakest topics");
    expect(s).not.toContain("tNone");
    expect(s).not.toContain("t90"); // 13th-best is cut by the limit of 10
    const ids = [...s.matchAll(/`w(\d{2})`/g)].map((m) => Number(m[1]));
    expect(ids).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(s).toContain("0%");
    expect(s).toContain("45%");
  });

  it("weakest topics: all untested -> _none_", () => {
    expect(section(renderReport(base({ topics: [topic("x", null, 0)] })), "Weakest topics")).toContain("_none_");
  });

  it("flagged cards list front, reason and date", () => {
    const md = renderReport(
      base({ flags: [{ cardId: "c1", front: "What is\nCAP?", reason: "ambiguous | answer", createdAt: "2026-12-10T01:00:00.000Z" }] }),
    );
    const s = section(md, "Flagged cards");
    expect(s).not.toContain("_none_");
    expect(s).toContain("c1");
    expect(s).toContain("What is CAP?"); // newlines collapsed to one line
    expect(s).toContain("ambiguous | answer");
    expect(s).toContain("2026-12-10");
  });

  it("leeches sorted by lapses desc", () => {
    const s = section(
      renderReport(
        base({
          leeches: [
            { cardId: "a", front: "A", lapses: 6 },
            { cardId: "b", front: "B", lapses: 9 },
          ],
        }),
      ),
      "Leeches",
    );
    expect(s.indexOf("`b`")).toBeLessThan(s.indexOf("`a`"));
    expect(s).toContain("9 lapses");
  });

  it("grading notes: only score <= 1, newest day first, max 20", () => {
    const notes = [
      { questionId: "ok", prompt: "fine", score: 2, note: "good", day: "2026-12-10" },
      { questionId: "perfect", prompt: "fine", score: 3, note: "perfect", day: "2026-12-10" },
      { questionId: "old", prompt: "P-old", score: 0, note: "thiếu: A", day: "2026-11-20" },
      { questionId: "new", prompt: "P-new", score: 1, note: "thiếu: B", day: "2026-12-10" },
      ...Array.from({ length: 25 }, (_, i) => ({
        questionId: `bulk${i}`,
        prompt: "p",
        score: 0,
        note: "n",
        day: "2026-12-01",
      })),
    ];
    const s = section(renderReport(base({ gradingNotes: notes })), "Grading notes (last 30 days)");
    expect(s).not.toContain("`ok`");
    expect(s).not.toContain("`perfect`");
    expect(s).toContain("thiếu: B");
    expect(s.indexOf("`new`")).toBeLessThan(s.indexOf("`bulk0`"));
    expect(s).not.toContain("`old`"); // cut by the limit of 20
    expect((s.match(/^- /gm) ?? []).length).toBe(20);
  });

  it("grading notes: null note renders a placeholder, all-good -> _none_", () => {
    const s = section(
      renderReport(base({ gradingNotes: [{ questionId: "q", prompt: "P", score: 0, note: null, day: "2026-12-10" }] })),
      "Grading notes (last 30 days)",
    );
    expect(s).toContain("(no note)");
    const none = section(
      renderReport(base({ gradingNotes: [{ questionId: "q", prompt: "P", score: 3, note: "x", day: "2026-12-10" }] })),
      "Grading notes (last 30 days)",
    );
    expect(none).toContain("_none_");
  });

  it("runway lists tracks and marks low ones", () => {
    const s = section(
      renderReport(
        base({
          runway: [
            { trackId: "tech", remainingTopics: 12 },
            { trackId: "jp", remainingTopics: 2 },
          ],
        }),
      ),
      "Runway",
    );
    expect(s).toContain("tech");
    expect(s).toContain("12");
    expect(s).toMatch(/jp.*2.*LOW/);
    expect(s).not.toMatch(/tech.*LOW/);
  });

  it("summarises 30-day reviews and retention", () => {
    expect(renderReport(base({ reviews30d: 120, retention30d: 0.876 }))).toMatch(/120 reviews.*88%/s);
    expect(renderReport(base({ reviews30d: 0, retention30d: null }))).toContain("n/a");
  });
});

describe("lapsesFromFsrsJson", () => {
  it("reads lapses", () => {
    expect(lapsesFromFsrsJson('{"lapses":7,"state":3}')).toBe(7);
  });
  it("falls back to 0 on missing/invalid", () => {
    expect(lapsesFromFsrsJson("{}")).toBe(0);
    expect(lapsesFromFsrsJson("nope")).toBe(0);
  });
});

describe("reviewStats", () => {
  it("mirrors getProgress: retention counts only Review-state reviews, rating != 1 is remembered", () => {
    const logs = [
      { rating: 3, revlogJson: '{"state":2}' },
      { rating: 1, revlogJson: '{"state":2}' },
      { rating: 1, revlogJson: '{"state":1}' }, // learning: ignored for retention
      { rating: 3, revlogJson: null },
    ];
    expect(reviewStats(logs)).toEqual({ reviews30d: 4, retention30d: 0.5 });
  });
  it("null retention without Review-state logs", () => {
    expect(reviewStats([])).toEqual({ reviews30d: 0, retention30d: null });
  });
});
