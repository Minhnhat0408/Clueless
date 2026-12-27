/**
 * The second line of each row on the Settings index, and which tab stays lit on the pages below a tab.
 * Pure (no DOM, no React): the node test project imports it.
 */
import type { YourCourses } from "../../core/authoring";
import type { DomainSetting, Settings } from "../../core/types";
import { plural } from "./catalog";
import { draftsWaiting } from "./courses";
import type { SkyChoice } from "./skyChoice";

export function studyValue(domains: readonly DomainSetting[]): string {
  if (domains.length === 0) return "No courses yet";
  const courses = plural(domains.length, "course");
  const on = domains.filter((d) => d.enabled);
  if (on.length === 0) return `${courses}, switched off`;
  const lessons = on.reduce((n, d) => n + d.lessonsPerDay, 0);
  return `${courses}, ${lessons === 0 ? "review only" : `${plural(lessons, "new lesson")} a day`}`;
}

export const limitsValue = (s: Settings) =>
  `${plural(s.newCardsPerDay, "card")}, ${plural(s.maxReviewsPerDay, "review")}, ${plural(s.testSize, "question")}`;

export function coursesValue(overview: YourCourses): string {
  const n = overview.courses.length + (overview.seed?.length ?? 0);
  if (n === 0) return "None yet";
  const waiting = draftsWaiting(overview);
  return `${plural(n, "course")}, ${waiting === 0 ? "nothing waiting" : `${plural(waiting, "draft")} waiting`}`;
}

export function skyValue({ weather, phase }: SkyChoice): string {
  const w = weather === "live" ? "live weather" : weather;
  const p = phase === "live" ? "live time" : phase;
  return `${w.charAt(0).toUpperCase()}${w.slice(1)}, ${p}`;
}

export type Tab = "/" | "/review" | "/test" | "/library" | "/progress" | "/settings";
const TABS: readonly Tab[] = ["/", "/review", "/test", "/library", "/progress", "/settings"];

/**
 * The tab to light on `pathname`, or null. The course catalog belongs to whichever tab it was opened from
 * (`state.tab` on the link), to Settings otherwise.
 */
export function navTab(pathname: string, state?: unknown): Tab | null {
  const top = `/${pathname.split("/")[1] ?? ""}`;
  if (top === "/explore" || top === "/c") {
    const from = (state as { tab?: unknown } | null | undefined)?.tab;
    return TABS.find((t) => t === from) ?? "/settings";
  }
  if (top === "/courses" || top === "/reports") return "/settings";
  return TABS.find((t) => t === top) ?? null;
}
