import { describe, expect, it } from "vitest";
import {
  addPending,
  parsePending,
  pendingFor,
  prunePending,
  removePending,
  type PendingGrade,
} from "../../src/web/lib/pending";

function entry(over: Partial<PendingGrade> = {}): PendingGrade {
  const attemptId = over.attemptId ?? 7;
  return {
    email: "me@x",
    questionId: "be-idx-q02",
    clientAttemptId: "abcdef12-3456",
    attemptId,
    studyDay: "2026-12-11",
    topicTitle: "Index",
    prompt: "Vì sao…?",
    result: { attemptId, modelAnswer: "B-tree", rubric: ["a", "b"], gradingPrompt: "PROMPT" },
    ...over,
  };
}

describe("parsePending", () => {
  it("round-trips valid entries", () => {
    const list = [entry(), entry({ attemptId: 8, email: null })];
    expect(parsePending(JSON.stringify(list))).toEqual(list);
  });

  it("drops malformed data without throwing", () => {
    expect(parsePending(null)).toEqual([]);
    expect(parsePending("")).toEqual([]);
    expect(parsePending("{not json")).toEqual([]);
    expect(parsePending(JSON.stringify({ a: 1 }))).toEqual([]);
    const bad = [
      { ...entry(), attemptId: "7" },
      { ...entry(), studyDay: "11/12" },
      { ...entry(), result: { ...entry().result, rubric: [1] } },
      { ...entry(), result: { ...entry().result, attemptId: 99 } },
      { ...entry(), email: 5 },
      null,
    ];
    expect(parsePending(JSON.stringify([...bad, entry()]))).toEqual([entry()]);
  });
});

describe("prunePending", () => {
  it("keeps the last 2 study days and drops older or future entries", () => {
    const list = ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12"].map((d, i) =>
      entry({ attemptId: i + 1, studyDay: d }),
    );
    expect(prunePending(list, "2026-12-11").map((p) => p.studyDay)).toEqual(["2026-12-09", "2026-12-10", "2026-12-11"]);
  });

  it("works across a month boundary", () => {
    expect(prunePending([entry({ studyDay: "2026-11-30" })], "2026-12-02")).toHaveLength(1);
    expect(prunePending([entry({ studyDay: "2026-11-29" })], "2026-12-02")).toHaveLength(0);
  });
});

describe("pendingFor / add / remove", () => {
  const mine = entry({ attemptId: 1 });
  const theirs = entry({ attemptId: 2, email: "friend@x" });
  const unknown = entry({ attemptId: 3, email: null });

  it("shows the user's own and owner-unknown entries", () => {
    expect(pendingFor([mine, theirs, unknown], "me@x").map((p) => p.attemptId)).toEqual([1, 3]);
    expect(pendingFor([mine, theirs, unknown], null)).toHaveLength(3);
  });

  it("adds (replacing the same attempt) and removes by attempt id", () => {
    const updated = { ...mine, topicTitle: "new" };
    expect(addPending([mine, theirs], updated)).toEqual([theirs, updated]);
    expect(removePending([mine, theirs], 1)).toEqual([theirs]);
    expect(removePending([mine], 42)).toEqual([mine]);
  });
});
