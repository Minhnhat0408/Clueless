import { describe, expect, it } from "vitest";
import type { AuthoredCourse } from "../../src/core/authoring";
import {
  courseFacts,
  courseLink,
  dropFromDraft,
  leaveText,
  mergeSettings,
  missingToShare,
  outlineSections,
  paragraphs,
  removeCourseText,
  settingsChanged,
  toSettings,
} from "../../src/web/lib/catalog";

const course = (over: Partial<AuthoredCourse> = {}): AuthoredCourse => ({
  id: "u1-go",
  name: "Go",
  summary: "Concurrency",
  description: "Long",
  language: "English",
  visibility: "private",
  slug: null,
  learners: 0,
  lessons: [{ id: "u1-go-a", title: "A", order: 1, state: "live", cards: 1, questions: 1, draftUpdatedAt: null }],
  ...over,
});

describe("missingToShare", () => {
  it("is empty for a complete course", () => {
    expect(missingToShare(toSettings(course()), course().lessons, "Minh")).toEqual([]);
  });
  it("lists every missing piece, blank counting as missing", () => {
    const c = course({ name: " ", summary: "", description: "  \n", language: "", lessons: [] });
    expect(missingToShare(toSettings(c), c.lessons, "  ")).toEqual([
      "a public name for you",
      "a course name",
      "a summary",
      "a description",
      "a language",
      "at least one published lesson",
    ]);
  });
  it("counts an edited lesson as published, a draft not", () => {
    const l = course().lessons[0]!;
    expect(missingToShare(toSettings(course()), [{ ...l, state: "edited" }], "M")).toEqual([]);
    expect(missingToShare(toSettings(course()), [{ ...l, state: "draft" }], "M")).toEqual(["at least one published lesson"]);
  });
});

describe("share form", () => {
  it("is dirty only when a field differs", () => {
    const c = course();
    expect(settingsChanged(toSettings(c), c)).toBe(false);
    expect(settingsChanged({ ...toSettings(c), visibility: "link" }, c)).toBe(true);
  });
  it("builds the link from the slug", () => {
    expect(courseLink("https://x.dev", "go-a1")).toBe("https://x.dev/c/go-a1");
  });
});

describe("words", () => {
  it("counts in whole phrases", () => {
    expect(courseFacts({ lessons: 1, learners: 0, language: "English" })).toBe("1 lesson, no learners yet, in English");
    expect(courseFacts({ lessons: 12, learners: 1, language: "" })).toBe("12 lessons, 1 person studying");
    expect(courseFacts({ lessons: 2, learners: 3, language: "" })).toBe("2 lessons, 3 people studying");
  });
  it("warns about rejoining only for a private course", () => {
    expect(leaveText(true)).toMatch(/can't join again/);
    expect(leaveText(false)).not.toMatch(/can't join again/);
  });
  it("says learners keep the last version when a course with learners is removed", () => {
    expect(removeCourseText(0)).not.toMatch(/keep the last version/);
    expect(removeCourseText(2)).toMatch(/2 people studying it keep the last version/);
    expect(removeCourseText(1)).toMatch(/1 person studying it keeps the last version/);
  });
  it("splits a description into paragraphs, leaving markup as text", () => {
    expect(paragraphs("a <b>\nb\r\n\r\n\n c \n")).toEqual(["a <b>\nb", "c"]);
    expect(paragraphs("  ")).toEqual([]);
  });
});

describe("outlineSections", () => {
  it("groups by section in first-appearance order and numbers lessons by position", () => {
    const o = [
      { title: "a", section: "X", planned: false },
      { title: "b", section: null, planned: true },
      { title: "c", section: "X", planned: false },
    ];
    expect(outlineSections(o)).toEqual([
      { section: "X", lessons: [{ n: 1, title: "a", planned: false }, { n: 3, title: "c", planned: false }] },
      { section: null, lessons: [{ n: 2, title: "b", planned: true }] },
    ]);
  });
});

describe("dropFromDraft", () => {
  it("removes one row and keeps the other unsaved edits", () => {
    const draft = { a: { enabled: false, lessonsPerDay: "3" }, b: { enabled: true, lessonsPerDay: "1" } };
    expect(dropFromDraft(draft, "b")).toEqual({ a: draft.a });
  });
});

describe("mergeSettings", () => {
  const base = { name: "Go", summary: "", description: "", language: "", visibility: "private" as const };
  it("takes what changed on the server and keeps what was typed here", () => {
    const fresh = { ...base, summary: "from the AI", language: "English" };
    expect(mergeSettings({ ...base, language: "French" }, base, fresh)).toEqual({ ...fresh, language: "French" });
  });
});
