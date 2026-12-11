import { describe, expect, it } from "vitest";
import { buildGradingPrompt, parseScoreLine } from "../../src/core/grading";

describe("parseScoreLine", () => {
  const expected = { score: 2, note: "isolation level" };
  it.each([
    "SCORE: 2/3 · thiếu: isolation level",
    "**SCORE: 2/3** · thiếu: isolation level",
    "SCORE：2／3 · thiếu：isolation level",
    "blah\nSCORE: 2 / 3 · thiếu: isolation level\nthanks",
  ])("parses %j", (text) => {
    expect(parseScoreLine(text)).toEqual(expected);
  });

  it.each(["SCORE: 2/3 — thiếu: x", "SCORE: 2/3 – thiếu: x", "SCORE: 2/3, thiếu: x", "SCORE: 2/3: thiếu: x"])(
    "accepts alternative separator %j",
    (text) => {
      expect(parseScoreLine(text)).toEqual({ score: 2, note: "x" });
    },
  );

  it.each(["SCORE: 4/3", "SCORE: 2/5", "SCORE: 2/30", "no score here"])("returns null for %j", (text) => {
    expect(parseScoreLine(text)).toBeNull();
  });

  it("takes the last SCORE line", () => {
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
    prompt: "Vì sao index B-tree tăng tốc truy vấn range?",
    modelAnswer: "Vì dữ liệu được sắp xếp nên duyệt tuần tự theo lá.",
    rubric: ["Nêu được tính sắp xếp", "Nhắc tới leaf node liên kết"],
  };
  const answer = "Vì nó sắp xếp, có  `code`\nvà xuống dòng.";
  const out = buildGradingPrompt(q, answer);
  it("contains all parts", () => {
    expect(out).toContain(q.prompt);
    expect(out).toContain(q.modelAnswer);
    for (const r of q.rubric) expect(out).toContain(r);
    expect(out).toContain(answer);
    expect(out).toContain('SCORE: <0-3>/3 · thiếu: <ý còn thiếu hoặc "không">');
  });

  it("without a domain keeps the senior backend reviewer role", () => {
    expect(out.split("\n")[0]).toContain("senior backend engineer");
  });

  it("with a domain name uses a strict examiner of that domain, same SCORE line", () => {
    const jp = buildGradingPrompt(q, answer, { domainName: "Tiếng Nhật thương mại" });
    const first = jp.split("\n")[0]!;
    expect(first).toContain("Bạn là giám khảo nghiêm khắc về Tiếng Nhật thương mại");
    expect(first).not.toContain("backend");
    expect(jp.split("\n").at(-1)).toBe(out.split("\n").at(-1));
    expect(jp).toContain('SCORE: <0-3>/3 · thiếu: <ý còn thiếu hoặc "không">');
    expect(jp).toContain(answer);
  });
});
