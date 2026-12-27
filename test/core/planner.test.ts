import { describe, expect, it } from "vitest";
import { planToday } from "../../src/core/planner";
import { DEFAULT_SETTINGS, type PlanInput, type DomainPlanInput } from "../../src/core/types";

const topic = (id: string) => ({ id, title: `Title ${id}`, domainName: "Backend" });

const domain = (over: Partial<DomainPlanInput> = {}): DomainPlanInput => ({
  id: "be",
  name: "Backend",
  trackId: "tech",
  trackName: "Kỹ thuật",
  lessonsPerDay: 1,
  completedToday: 0,
  next: topic("t1"),
  remainingTopics: 20,
  ...over,
});

const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  studyDay: "2026-12-11",
  settings: { ...DEFAULT_SETTINGS },
  dueCount: 30,
  pendingNewCards: 0,
  busy: false,
  reviewsDoneToday: 0,
  domains: [domain(), domain({ id: "biz", name: "Business JP", trackId: "jp", trackName: "Tiếng Nhật", next: topic("j1") })],
  testRemaining: 8,
  streak: 3,
  ...over,
});

describe("planToday", () => {
  it("normal day: reviews, test, one lesson per domain", () => {
    const plan = planToday(input());
    expect(plan).toEqual({
      studyDay: "2026-12-11",
      reviews: { due: 30, remainingCap: 150, done: 0 },
      test: { remaining: 8 },
      lessons: [
        { domainId: "be", domainName: "Backend", trackId: "tech", trackName: "Kỹ thuật", topic: topic("t1"), doneForToday: false },
        { domainId: "biz", domainName: "Business JP", trackId: "jp", trackName: "Tiếng Nhật", topic: topic("j1"), doneForToday: false },
      ],
      pausedNewLessons: false,
      pauseReason: null,
      busy: false,
      lowRunway: [],
      streak: 3,
      revival: null,
      revivedDay: null,
    });
  });

  it("due backlog above backlogPause pauses every lesson", () => {
    const plan = planToday(input({ dueCount: 250 }));
    expect(plan.pausedNewLessons).toBe(true);
    expect(plan.pauseReason).toBe("backlog");
    expect(plan.lessons.every((l) => l.topic === null)).toBe(true);
    expect(plan.reviews.due).toBe(250);
  });

  it("backlog exactly at backlogPause does not pause", () => {
    expect(planToday(input({ dueCount: 200 })).pausedNewLessons).toBe(false);
  });

  it("pending new cards above newCardsPerDay pauses lessons", () => {
    const plan = planToday(input({ pendingNewCards: 16 }));
    expect(plan.pausedNewLessons).toBe(true);
    expect(plan.pauseReason).toBe("pending");
    expect(plan.lessons.every((l) => l.topic === null)).toBe(true);
  });

  it("pending new cards equal to newCardsPerDay does not pause", () => {
    const plan = planToday(input({ pendingNewCards: 15 }));
    expect(plan.pausedNewLessons).toBe(false);
    expect(plan.pauseReason).toBeNull();
    expect(plan.lessons.map((l) => l.topic?.id)).toEqual(["t1", "j1"]);
  });

  it("backlog wins over pending as the pause reason", () => {
    expect(planToday(input({ dueCount: 250, pendingNewCards: 99 })).pauseReason).toBe("backlog");
  });

  it("busy day: 10 reviews total, no test, no lessons", () => {
    const plan = planToday(input({ busy: true, reviewsDoneToday: 3, dueCount: 250, pendingNewCards: 99 }));
    expect(plan.busy).toBe(true);
    expect(plan.reviews.remainingCap).toBe(7);
    expect(plan.test.remaining).toBe(0);
    expect(plan.lessons.every((l) => l.topic === null)).toBe(true);
    expect(plan.pausedNewLessons).toBe(true);
    expect(plan.pauseReason).toBe("busy");
  });

  it("busy day cap never goes negative and respects a lower maxReviewsPerDay", () => {
    expect(planToday(input({ busy: true, reviewsDoneToday: 12 })).reviews.remainingCap).toBe(0);
    const low = { ...DEFAULT_SETTINGS, maxReviewsPerDay: 4 };
    expect(planToday(input({ busy: true, settings: low })).reviews.remainingCap).toBe(4);
  });

  it("remaining review cap = maxReviewsPerDay - reviews done today, floored at 0", () => {
    expect(planToday(input({ reviewsDoneToday: 140 })).reviews.remainingCap).toBe(10);
    expect(planToday(input({ reviewsDoneToday: 151 })).reviews.remainingCap).toBe(0);
  });

  it("low runway: < 5 remaining topics is listed, 5 is not", () => {
    const plan = planToday(
      input({
        domains: [
          domain({ id: "be", remainingTopics: 4 }),
          domain({ id: "sd", remainingTopics: 5 }),
          domain({ id: "aws", remainingTopics: 0, next: null }),
        ],
      }),
    );
    expect(plan.lowRunway).toEqual([
      { domainId: "be", remainingTopics: 4 },
      { domainId: "aws", remainingTopics: 0 },
    ]);
  });

  it("domain that met lessonsPerDay is done for today", () => {
    const plan = planToday(
      input({
        domains: [
          domain({ id: "be", completedToday: 1, lessonsPerDay: 1 }),
          domain({ id: "aws", completedToday: 1, lessonsPerDay: 2, next: topic("a2") }),
        ],
      }),
    );
    expect(plan.lessons[0]).toMatchObject({ domainId: "be", doneForToday: true, topic: null });
    expect(plan.lessons[1]).toMatchObject({ domainId: "aws", doneForToday: false, topic: topic("a2") });
  });

  it("lessonsPerDay 0 → domain omitted from lessons and lowRunway (review only)", () => {
    const plan = planToday(
      input({
        domains: [
          domain({ id: "be", lessonsPerDay: 0, completedToday: 0, remainingTopics: 2 }),
          domain({ id: "aws", remainingTopics: 3, next: topic("a1") }),
        ],
      }),
    );
    expect(plan.lessons.map((l) => l.domainId)).toEqual(["aws"]);
    expect(plan.lowRunway).toEqual([{ domainId: "aws", remainingTopics: 3 }]);
    expect(plan.lessons.some((l) => l.doneForToday)).toBe(false);
  });

  it("doneForToday is still reported while paused", () => {
    const plan = planToday(input({ dueCount: 999, domains: [domain({ completedToday: 1 })] }));
    expect(plan.lessons[0]).toMatchObject({ doneForToday: true, topic: null });
  });

  it("domain without a next topic gets topic null but is not done", () => {
    const plan = planToday(input({ domains: [domain({ next: null, remainingTopics: 0 })] }));
    expect(plan.lessons[0]).toMatchObject({ topic: null, doneForToday: false });
  });

  it("is data-driven: a 3rd domain appears in the output, in input order", () => {
    const plan = planToday(
      input({
        domains: [
          domain(),
          domain({ id: "biz", name: "Business JP", trackId: "jp", trackName: "Tiếng Nhật", next: topic("j1") }),
          domain({ id: "chords", name: "Chords", trackId: "guitar", trackName: "Guitar", next: topic("g1") }),
        ],
      }),
    );
    expect(plan.lessons.map((l) => l.domainId)).toEqual(["be", "biz", "chords"]);
    expect(plan.lessons[2]).toEqual({
      domainId: "chords",
      domainName: "Chords",
      trackId: "guitar",
      trackName: "Guitar",
      topic: topic("g1"),
      doneForToday: false,
    });
  });
});
