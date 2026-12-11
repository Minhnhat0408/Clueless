import { describe, expect, it } from "vitest";
import { planToday } from "../../src/core/planner";
import { DEFAULT_SETTINGS, type PlanInput, type TrackPlanInput } from "../../src/core/types";

const topic = (id: string) => ({ id, title: `Title ${id}`, domainName: "Backend" });

const track = (over: Partial<TrackPlanInput> = {}): TrackPlanInput => ({
  id: "tech",
  name: "Kỹ thuật",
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
  tracks: [track(), track({ id: "jp", name: "Tiếng Nhật", next: topic("j1") })],
  testRemaining: 8,
  streak: 3,
  ...over,
});

describe("planToday", () => {
  it("normal day: reviews, test, one lesson per track", () => {
    const plan = planToday(input());
    expect(plan).toEqual({
      studyDay: "2026-12-11",
      reviews: { due: 30, remainingCap: 150 },
      test: { remaining: 8 },
      lessons: [
        { trackId: "tech", trackName: "Kỹ thuật", topic: topic("t1"), doneForToday: false },
        { trackId: "jp", trackName: "Tiếng Nhật", topic: topic("j1"), doneForToday: false },
      ],
      pausedNewLessons: false,
      pauseReason: null,
      busy: false,
      lowRunway: [],
      streak: 3,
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
        tracks: [
          track({ id: "tech", remainingTopics: 4 }),
          track({ id: "jp", remainingTopics: 5 }),
          track({ id: "empty", remainingTopics: 0, next: null }),
        ],
      }),
    );
    expect(plan.lowRunway).toEqual([
      { trackId: "tech", remainingTopics: 4 },
      { trackId: "empty", remainingTopics: 0 },
    ]);
  });

  it("track that met lessonsPerDay is done for today", () => {
    const plan = planToday(
      input({
        tracks: [
          track({ id: "tech", completedToday: 1, lessonsPerDay: 1 }),
          track({ id: "jp", completedToday: 1, lessonsPerDay: 2, next: topic("j2") }),
        ],
      }),
    );
    expect(plan.lessons[0]).toMatchObject({ trackId: "tech", doneForToday: true, topic: null });
    expect(plan.lessons[1]).toMatchObject({ trackId: "jp", doneForToday: false, topic: topic("j2") });
  });

  it("doneForToday is still reported while paused", () => {
    const plan = planToday(input({ dueCount: 999, tracks: [track({ completedToday: 1 })] }));
    expect(plan.lessons[0]).toMatchObject({ doneForToday: true, topic: null });
  });

  it("track without a next topic gets topic null but is not done", () => {
    const plan = planToday(input({ tracks: [track({ next: null, remainingTopics: 0 })] }));
    expect(plan.lessons[0]).toMatchObject({ topic: null, doneForToday: false });
  });

  it("is data-driven: a 3rd track appears in the output, in input order", () => {
    const plan = planToday(
      input({
        tracks: [
          track(),
          track({ id: "jp", name: "Tiếng Nhật", next: topic("j1") }),
          track({ id: "guitar", name: "Guitar", next: topic("g1") }),
        ],
      }),
    );
    expect(plan.lessons.map((l) => l.trackId)).toEqual(["tech", "jp", "guitar"]);
    expect(plan.lessons[2]).toEqual({ trackId: "guitar", trackName: "Guitar", topic: topic("g1"), doneForToday: false });
  });
});
