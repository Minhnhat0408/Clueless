import { describe, expect, it } from "vitest";
import { pickTestQuestions, type TestCandidate } from "../../src/core/test-picker";

const TODAY = "2026-12-11";
const NOW = "2026-12-11T03:00:00.000Z"; // 12:00 JST on study day 2026-12-11

const pick = (candidates: TestCandidate[], opts: { answered?: string[]; size?: number } = {}) =>
  pickTestQuestions({
    candidates,
    answeredToday: new Set(opts.answered ?? []),
    today: TODAY,
    now: NOW,
    size: opts.size ?? 8,
  });

describe("pickTestQuestions", () => {
  it("excludes questions of a topic completed today (or later)", () => {
    expect(
      pick([
        { id: "today", topicCompletedDay: TODAY, dueAt: null },
        { id: "future", topicCompletedDay: "2026-12-12", dueAt: null },
        { id: "yesterday", topicCompletedDay: "2026-12-10", dueAt: null },
      ]),
    ).toEqual(["yesterday"]);
  });

  it("excludes questions answered today", () => {
    expect(
      pick(
        [
          { id: "a", topicCompletedDay: "2026-12-01", dueAt: null },
          { id: "b", topicCompletedDay: "2026-12-01", dueAt: "2026-12-10T00:00:00.000Z" },
          { id: "c", topicCompletedDay: "2026-12-01", dueAt: null },
        ],
        { answered: ["a", "b"] },
      ),
    ).toEqual(["c"]);
  });

  it("excludes questions not due yet, includes ones due earlier today and exactly now", () => {
    expect(
      pick([
        { id: "later-today", topicCompletedDay: "2026-12-01", dueAt: "2026-12-11T05:00:00.000Z" },
        { id: "tomorrow", topicCompletedDay: "2026-12-01", dueAt: "2026-12-12T03:00:00.000Z" },
        { id: "earlier-today", topicCompletedDay: "2026-12-01", dueAt: "2026-12-11T01:00:00.000Z" },
        { id: "exactly-now", topicCompletedDay: "2026-12-01", dueAt: NOW },
      ]),
    ).toEqual(["earlier-today", "exactly-now"]);
  });

  it("orders overdue by oldest dueAt first, then never-seen by oldest topicCompletedDay", () => {
    expect(
      pick([
        { id: "new-late", topicCompletedDay: "2026-12-09", dueAt: null },
        { id: "due-recent", topicCompletedDay: "2026-11-01", dueAt: "2026-12-10T00:00:00.000Z" },
        { id: "new-early", topicCompletedDay: "2026-12-02", dueAt: null },
        { id: "due-old", topicCompletedDay: "2026-12-05", dueAt: "2026-12-01T00:00:00.000Z" },
      ]),
    ).toEqual(["due-old", "due-recent", "new-early", "new-late"]);
  });

  it("breaks ties by question id (deterministic)", () => {
    expect(
      pick([
        { id: "q2", topicCompletedDay: "2026-12-01", dueAt: null },
        { id: "q1", topicCompletedDay: "2026-12-01", dueAt: null },
        { id: "d2", topicCompletedDay: "2026-12-01", dueAt: "2026-12-05T00:00:00.000Z" },
        { id: "d1", topicCompletedDay: "2026-12-01", dueAt: "2026-12-05T00:00:00.000Z" },
      ]),
    ).toEqual(["d1", "d2", "q1", "q2"]);
  });

  it("respects size (overdue first), and size 0 or negative gives nothing", () => {
    const candidates: TestCandidate[] = [
      { id: "n1", topicCompletedDay: "2026-12-01", dueAt: null },
      { id: "n2", topicCompletedDay: "2026-12-02", dueAt: null },
      { id: "d1", topicCompletedDay: "2026-12-03", dueAt: "2026-12-04T00:00:00.000Z" },
    ];
    expect(pick(candidates, { size: 2 })).toEqual(["d1", "n1"]);
    expect(pick(candidates, { size: 0 })).toEqual([]);
    expect(pick(candidates, { size: -3 })).toEqual([]);
  });

  it("does not mutate the candidates array", () => {
    const candidates: TestCandidate[] = [
      { id: "b", topicCompletedDay: "2026-12-02", dueAt: null },
      { id: "a", topicCompletedDay: "2026-12-01", dueAt: null },
    ];
    pick(candidates);
    expect(candidates.map((c) => c.id)).toEqual(["b", "a"]);
  });
});
