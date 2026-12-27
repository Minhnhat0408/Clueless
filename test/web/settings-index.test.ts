import { describe, expect, it } from "vitest";
import type { AuthoringOverview } from "../../src/core/authoring";
import type { DomainSetting } from "../../src/core/types";
import { coursesValue, limitsValue, navTab, skyValue, studyValue } from "../../src/web/lib/settingsIndex";

const d = (enabled: boolean, lessonsPerDay: number) => ({ enabled, lessonsPerDay }) as DomainSetting;
const lesson = (state: "draft" | "live" | "edited") => ({ id: state, title: "t", order: 1, state, cards: 0, questions: 0, draftUpdatedAt: null });

describe("settings index values", () => {
  it("sums only the courses that are on", () => {
    expect(studyValue([])).toBe("No courses yet");
    expect(studyValue([d(false, 2)])).toBe("1 course, switched off");
    expect(studyValue([d(true, 2), d(true, 3), d(false, 9)])).toBe("3 courses, 5 new lessons a day");
    expect(studyValue([d(true, 1)])).toBe("1 course, 1 new lesson a day");
    expect(studyValue([d(true, 0), d(true, 0)])).toBe("2 courses, review only");
  });
  it("says the daily limits", () => {
    expect(limitsValue({ newCardsPerDay: 15, maxReviewsPerDay: 150, testSize: 8, backlogPause: 200 })).toBe("15 cards, 150 reviews, 8 questions");
  });
  it("counts courses and what waits", () => {
    const o = (...states: ("draft" | "live" | "edited")[][]) => ({ courses: states.map((s) => ({ lessons: s.map(lesson) })) }) as AuthoringOverview;
    expect(coursesValue(o())).toBe("None yet");
    expect(coursesValue(o(["draft", "edited", "live"]))).toBe("1 course, 2 drafts waiting");
    expect(coursesValue(o(["live"], []))).toBe("2 courses, nothing waiting");
    const seed = { id: "be", name: "Backend", visibility: "public" as const, slug: "be", lessons: 2, planned: 1, learners: 0 };
    expect(coursesValue({ ...o(["draft"]), seed: [seed] })).toBe("2 courses, 1 draft waiting");
  });
  it("names the sky", () => {
    expect(skyValue({ weather: "live", phase: "live" })).toBe("Live weather, live time");
    expect(skyValue({ weather: "rain", phase: "night" })).toBe("Rain, night");
  });
});

describe("navTab", () => {
  it("keeps a tab lit on the pages below it", () => {
    expect(navTab("/")).toBe("/");
    expect(navTab("/settings/study")).toBe("/settings");
    expect(navTab("/courses/c/u1-x/share")).toBe("/settings");
    expect(navTab("/reports")).toBe("/settings");
    expect(navTab("/library/be-1")).toBe("/library");
    expect(navTab("/topic/be-1")).toBeNull();
  });
  it("remembers where Find a course was opened from", () => {
    expect(navTab("/explore")).toBe("/settings");
    expect(navTab("/explore", { tab: "/library" })).toBe("/library");
    expect(navTab("/c/go", { tab: "/" })).toBe("/");
    expect(navTab("/c/go", { tab: "/nope" })).toBe("/settings");
  });
});
