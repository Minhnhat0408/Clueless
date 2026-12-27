/**
 * Pure helpers for finding, joining and sharing courses (no DOM, no React): the node test project imports them.
 */
import type { AuthoredCourse, AuthoredLesson } from "../../core/authoring";
import type { CatalogDetail, CourseSettings, CourseVisibility } from "../../core/catalog";
import type { DomainsDraft } from "./settings";

export const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export const learnersText = (n: number) => (n === 0 ? "no learners yet" : `${n === 1 ? "1 person" : `${n} people`} studying`);

/** "12 lessons, 3 people studying, in English". */
export function courseFacts(c: { lessons: number; learners: number; language: string }): string {
  return [plural(c.lessons, "lesson"), learnersText(c.learners), c.language && `in ${c.language}`].filter(Boolean).join(", ");
}

/** The description is plain text: blank lines split it, single line breaks stay. */
export const paragraphs = (text: string): string[] =>
  text
    .replace(/\r\n?/g, "\n")
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);

export type OutlineSection = { section: string | null; lessons: { n: number; title: string; planned: boolean }[] };

/** The outline by section (first-appearance order); `n` is the lesson's place in the whole course. */
export function outlineSections(outline: CatalogDetail["outline"]): OutlineSection[] {
  const groups = new Map<string | null, OutlineSection>();
  outline.forEach((l, i) => {
    let g = groups.get(l.section);
    if (!g) groups.set(l.section, (g = { section: l.section, lessons: [] }));
    g.lessons.push({ n: i + 1, title: l.title, planned: l.planned });
  });
  return [...groups.values()];
}

export const leaveText = (isPrivate: boolean) =>
  `Its cards leave your review schedule. Your progress is kept.${isPrivate ? " This course is private, so you can't join again." : ""}`;

export function removeCourseText(learners: number): string {
  const yours = "Every lesson in it goes from your courses, drafts included. Its cards leave your review schedule; your review history is kept.";
  if (learners === 0) return yours;
  return `${yours} The ${learners === 1 ? "1 person" : `${learners} people`} studying it ${learners === 1 ? "keeps" : "keep"} the last version. Nobody new can join.`;
}

// ---------------------------------------------------------------------------
// Sharing (author side).

export const VISIBILITY: readonly { value: CourseVisibility; label: string; help: string }[] = [
  { value: "private", label: "Private", help: "Only you. Anyone who already joined keeps studying." },
  { value: "link", label: "Link only", help: "Anyone with the link can join. It isn't listed." },
  { value: "public", label: "Public", help: "Listed in Find a course for everyone here." },
];

export const toSettings = (c: AuthoredCourse): CourseSettings => ({
  name: c.name,
  summary: c.summary,
  description: c.description,
  language: c.language,
  visibility: c.visibility,
});

export const settingsChanged = (draft: CourseSettings, saved: AuthoredCourse) =>
  (Object.entries(toSettings(saved)) as [keyof CourseSettings, string][]).some(([k, v]) => draft[k] !== v);

/** For the author's own AI (MCP tool update_course_info), which may describe private courses only. */
export const describePrompt = (courseName: string) =>
  `In Clueless, look at the lessons of my course "${courseName}", then write its summary, description and language with update_course_info.`;

/** A counter is only worth showing near the limit. */
export const nearLimit = (length: number, max: number) => length >= max * 0.8;

/**
 * The server's values changed under an open form (a save that was tidied, or the author's AI writing): each field the
 * form had not touched (still as in `base`) takes the new value, a typed one stays.
 */
export function mergeSettings(draft: CourseSettings, base: CourseSettings, fresh: CourseSettings): CourseSettings {
  const out: Record<string, string> = { ...draft };
  for (const k of Object.keys(fresh) as (keyof CourseSettings)[]) if (draft[k] === base[k]) out[k] = fresh[k];
  return out as CourseSettings;
}

/** What still stands between this course and a link or a public listing, as the words of a list. */
export function missingToShare(draft: CourseSettings, lessons: readonly AuthoredLesson[], displayName: string): string[] {
  return [
    !displayName.trim() && "a public name for you",
    !draft.name.trim() && "a course name",
    !draft.summary.trim() && "a summary",
    !draft.description.trim() && "a description",
    !draft.language.trim() && "a language",
    !lessons.some((l) => l.state !== "draft") && "at least one published lesson",
  ].filter((x): x is string => x !== false);
}

export const SHARED_AS: Record<CourseVisibility, string> = { private: "Private", link: "Anyone with the link", public: "Public" };

export const courseLink = (origin: string, slug: string) => `${origin}/c/${slug}`;

// ---------------------------------------------------------------------------
// Settings "What to study".

/** After leaving a course: only its row goes from the unsaved draft, so it is not sent with the next Save. */
export function dropFromDraft(draft: DomainsDraft, id: string): DomainsDraft {
  const { [id]: _gone, ...rest } = draft;
  return rest;
}
