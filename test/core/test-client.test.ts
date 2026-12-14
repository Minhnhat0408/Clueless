import { describe, expect, it } from "vitest";
import { ApiError, AuthExpiredError } from "../../src/web/api";
import { gradeChoice, MAX_NOTE, pastePreview, shuffledOrder, testErrorAction } from "../../src/web/lib/test";

function seq(values: number[]): () => number {
  let i = 0;
  return () => values[i++ % values.length]!;
}

describe("shuffledOrder", () => {
  it("is a permutation of 0..n-1", () => {
    for (let n = 0; n <= 6; n++) {
      const order = shuffledOrder(n);
      expect([...order].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i));
    }
  });

  it("implements Fisher–Yates with the given random source", () => {
    // random() = 0 always swaps i with 0: [0,1,2,3] → i=3:[3,1,2,0] → i=2:[2,1,3,0] → i=1:[1,2,3,0]
    expect(shuffledOrder(4, () => 0)).toEqual([1, 2, 3, 0]);
    // random() just below 1 always picks j = i: identity.
    expect(shuffledOrder(4, () => 0.999)).toEqual([0, 1, 2, 3]);
    // i=2: j=floor(0.5·3)=1 → [0,2,1]; i=1: j=0 → [2,0,1]
    expect(shuffledOrder(3, seq([0.5, 0]))).toEqual([2, 0, 1]);
  });

  it("moves the authored answer slot around (not always identity)", () => {
    const firsts = new Set<number>();
    for (let i = 0; i < 200; i++) firsts.add(shuffledOrder(4)[0]!);
    expect(firsts.size).toBe(4);
  });
});

describe("testErrorAction", () => {
  it("maps 409 codes to Vietnamese and skips", () => {
    expect(testErrorAction(new ApiError(409, "already_answered"))).toEqual({ message: "You already answered this today", skip: true });
    expect(testErrorAction(new ApiError(409, "not_due"))).toEqual({ message: "This question isn't due yet", skip: true });
    expect(testErrorAction(new ApiError(409, "already_graded"))).toEqual({ message: "Already graded", skip: true });
    expect(testErrorAction(new ApiError(409, "conflict")).skip).toBe(true);
    expect(testErrorAction(new ApiError(409, "something_new")).skip).toBe(true);
  });

  it("skips 404", () => {
    expect(testErrorAction(new ApiError(404, "question")).skip).toBe(true);
  });

  it("stays on network / server errors (retry with the same attempt id)", () => {
    expect(testErrorAction(new ApiError(0, "Can't reach the server"))).toEqual({
      message: "Can't reach the server",
      skip: false,
    });
    expect(testErrorAction(new ApiError(500, "Internal error")).skip).toBe(false);
  });

  it("stays silent on session expiry", () => {
    expect(testErrorAction(new AuthExpiredError())).toEqual({ message: null, skip: false });
  });
});

describe("gradeChoice / pastePreview", () => {
  const claude = "Missing the index point.\n\n**SCORE: 1/3** · missing: x";

  it("uses the parsed line as grader claude", () => {
    expect(gradeChoice(claude, null)).toEqual({ score: 1, grader: "claude", note: "x" });
    expect(pastePreview(claude)).toEqual({ ok: true, text: "Score: 1/3. Missing: x" });
  });

  it("a self-grade button wins over the pasted line", () => {
    expect(gradeChoice(claude, 3)).toEqual({ score: 3, grader: "self" });
    expect(gradeChoice("", 0)).toEqual({ score: 0, grader: "self" });
  });

  it("returns null / an unreadable hint when no score line parses", () => {
    expect(gradeChoice("looks fine", null)).toBeNull();
    expect(pastePreview("looks fine")).toEqual({ ok: false, text: "Couldn't read a score — grade it yourself below" });
    expect(pastePreview("   ")).toBeNull();
  });

  it("omits a 'none' note (or the legacy 'không') in the preview and drops an empty note", () => {
    expect(pastePreview("SCORE: 3/3 · missing: none")).toEqual({ ok: true, text: "Score: 3/3" });
    expect(pastePreview("SCORE: 3/3 · thiếu: không")).toEqual({ ok: true, text: "Score: 3/3" });
    expect(pastePreview("SCORE: 2/3 · thiếu: x")).toEqual({ ok: true, text: "Score: 2/3. Missing: x" });
    expect(gradeChoice("SCORE: 2/3", null)).toEqual({ score: 2, grader: "claude" });
  });

  it("trims the note to the server limit", () => {
    const g = gradeChoice(`SCORE: 1/3 · missing: ${"a".repeat(1500)}`, null);
    expect(g?.note).toHaveLength(MAX_NOTE);
  });
});
