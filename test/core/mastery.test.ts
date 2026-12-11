import { describe, expect, it } from "vitest";
import { MASTERY_WINDOW, masteryFromAttempts, scoresByTopic } from "../../src/core/mastery";

describe("masteryFromAttempts", () => {
  it("is null accuracy with 0 attempts when never graded", () => {
    expect(masteryFromAttempts([])).toEqual({ accuracy: null, attempts: 0 });
  });
  it("averages score/3", () => {
    expect(masteryFromAttempts([3, 0])).toEqual({ accuracy: 0.5, attempts: 2 });
  });
  it("uses only the most recent 5 (input is newest first) but counts all attempts", () => {
    // newest five are all 3; the older zeros must not count
    const r = masteryFromAttempts([3, 3, 3, 3, 3, 0, 0]);
    expect(MASTERY_WINDOW).toBe(5);
    expect(r).toEqual({ accuracy: 1, attempts: 7 });
  });
});

describe("scoresByTopic", () => {
  it("groups scores per topic preserving order", () => {
    const m = scoresByTopic([
      { topicId: "a", score: 3 },
      { topicId: "b", score: 1 },
      { topicId: "a", score: 0 },
    ]);
    expect(m.get("a")).toEqual([3, 0]);
    expect(m.get("b")).toEqual([1]);
  });
  it("skips null scores", () => {
    const m = scoresByTopic([{ topicId: "a", score: null }]);
    expect(m.has("a")).toBe(false);
  });
});
