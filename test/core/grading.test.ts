import { describe, expect, it } from "vitest";
import { buildGradingPrompt, isNoneNote, parseScoreLine } from "../../src/core/grading";

describe("parseScoreLine", () => {
  const expected = { score: 2, note: "isolation level" };
  it.each([
    "SCORE: 2/3 · missing: isolation level",
    "SCORE: 2/3 · Missing: isolation level",
    "**SCORE: 2/3** · missing: isolation level",
    "SCORE：2／3 · missing：isolation level",
    "blah\nSCORE: 2 / 3 · missing: isolation level\nthanks",
    // legacy key from answers pasted before the English UI
    "SCORE: 2/3 · thiếu: isolation level",
    "**SCORE: 2/3** · thiếu: isolation level",
    "SCORE：2／3 · thiếu：isolation level",
    "blah\nSCORE: 2 / 3 · thiếu: isolation level\nthanks",
  ])("parses %j", (text) => {
    expect(parseScoreLine(text)).toEqual(expected);
  });

  it.each(["SCORE: 2/3 — missing: x", "SCORE: 2/3, missing: x", "SCORE: 2/3 — thiếu: x", "SCORE: 2/3 – thiếu: x", "SCORE: 2/3, thiếu: x", "SCORE: 2/3: thiếu: x"])(
    "accepts alternative separator %j",
    (text) => {
      expect(parseScoreLine(text)).toEqual({ score: 2, note: "x" });
    },
  );

  it.each(["SCORE: 4/3", "SCORE: 2/5", "SCORE: 2/30", "no score here"])("returns null for %j", (text) => {
    expect(parseScoreLine(text)).toBeNull();
  });

  it("takes the last SCORE line (new key)", () => {
    expect(parseScoreLine("SCORE: 1/3 · missing: a\nreconsidered\nSCORE: 3/3 · missing: none")).toEqual({
      score: 3,
      note: "none",
    });
  });

  it("takes the last SCORE line (legacy key)", () => {
    expect(
      parseScoreLine("SCORE: 1/3 · thiếu: a\nreconsidered\nSCORE: 3/3 · thiếu: không"),
    ).toEqual({ score: 3, note: "không" });
  });

  it("allows an empty note", () => {
    expect(parseScoreLine("SCORE: 3/3")).toEqual({ score: 3, note: "" });
  });
});

describe("buildGradingPrompt", () => {
  const q = {
    prompt: "Why does a B-tree index speed up range queries?",
    modelAnswer: "The data is sorted, so the leaves are walked in order.",
    rubric: ["Mentions the sort order", "Mentions linked leaf nodes"],
  };
  const answer = "Because it is sorted, with  `code`\nand a line break.";
  const out = buildGradingPrompt(q, answer);
  it("contains all parts", () => {
    expect(out).toContain(q.prompt);
    expect(out).toContain(q.modelAnswer);
    for (const r of q.rubric) expect(out).toContain(r);
    expect(out).toContain(answer);
    expect(out).toContain('SCORE: <0-3>/3 · missing: <missing points, or "none">');
    expect(out.split("\n").at(-1)).toBe('SCORE: <0-3>/3 · missing: <missing points, or "none">');
  });

  it("is in English, accepts English or Japanese answers and asks for English feedback", () => {
    expect(out).toContain("## Question");
    expect(out).toContain("## Model answer");
    expect(out).toContain("## Learner's answer");
    expect(out).toMatch(/answer in English or in Japanese/);
    expect(out).toMatch(/feedback in English/);
  });

  it("without a domain keeps the senior backend reviewer role", () => {
    expect(out.split("\n")[0]).toContain("senior backend engineer");
  });

  it("with a domain name uses a strict examiner of that domain, same SCORE line", () => {
    const jp = buildGradingPrompt(q, answer, { domainName: "Business Japanese" });
    const first = jp.split("\n")[0]!;
    expect(first).toContain("You are a strict examiner of Business Japanese.");
    expect(first).not.toContain("backend");
    expect(jp.split("\n").at(-1)).toBe(out.split("\n").at(-1));
    expect(jp).toContain('SCORE: <0-3>/3 · missing: <missing points, or "none">');
    expect(jp).toContain(answer);
  });
});

describe("isNoneNote", () => {
  it.each(["none", "None.", " none ", "không", "Không."])("treats %j as nothing missing", (n) => {
    expect(isNoneNote(n)).toBe(true);
  });
  it.each(["", "none of the edge cases", "x"])("keeps %j as a real note", (n) => {
    expect(isNoneNote(n)).toBe(false);
  });
});

describe("buildGradingPrompt: glosses", () => {
  it("sends the surface only (no gloss markup, no translations)", () => {
    const p = buildGradingPrompt(
      { prompt: "{冗長化|じょうちょうか|dự phòng}とは?", modelAnswer: "{可用性||tính sẵn sàng}を高める", rubric: ["{障害|しょうがい|sự cố}に強い"] },
      "answer",
    );
    expect(p).toContain("冗長化とは?");
    expect(p).toContain("可用性を高める");
    expect(p).toContain("- 障害に強い");
    expect(p).not.toMatch(/[{|}]|dự phòng/);
  });
});
