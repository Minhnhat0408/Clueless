// Web Push reminder content (FR11, FR13, FR14). Pure: the cron gathers the plan, this decides what to say.
import type { TodayPlan } from "./types";

export type ReminderKind = "morning" | "evening";

export interface Reminder {
  title: string;
  body: string;
  /** Where a tap on the notification takes the user (same-origin path). */
  url: string;
}

/** Saturday/Sunday by the calendar weekday of a `YYYY-MM-DD` study day (study days are JST dates). */
export function isWeekendDay(day: string): boolean {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6;
}

/**
 * The notification to send, or null to stay silent.
 *
 * - Weekends: always silent (weekdays-only study, FR6).
 * - morning: "Today: N cards · M test questions · lessons: <titles>".
 *   N = reviews actually allowed today (due, capped). Silent when there is nothing to do. The low-runway warning
 *   (FR13) is Today-page only: it never makes a push.
 * - evening: a nudge only if nothing was reviewed today (`reviewsDoneToday`, which TodayPlan lacks) and the
 *   day is not marked busy, and something is still waiting.
 */
export function buildReminder(
  kind: ReminderKind,
  plan: TodayPlan,
  isWeekend: boolean,
  reviewsDoneToday: number,
): Reminder | null {
  if (isWeekend) return null;
  const cards = Math.max(0, Math.min(plan.reviews.due, plan.reviews.remainingCap));
  const tests = plan.test.remaining;
  const lessons = plan.lessons.filter((l) => l.topic && !l.doneForToday).map((l) => l.topic!.title);
  const hasWork = cards > 0 || tests > 0 || lessons.length > 0;

  if (kind === "morning") {
    if (!hasWork) return null;
    const parts = [`${cards} ${cards === 1 ? "card" : "cards"}`, `${tests} test ${tests === 1 ? "question" : "questions"}`];
    if (lessons.length > 0) parts.push(`lessons: ${lessons.join(", ")}`);
    return { title: "Clueless · Today's study", body: `Today: ${parts.join(" · ")}`, url: "/" };
  }

  if (reviewsDoneToday > 0 || plan.busy || !hasWork) return null;
  const body =
    cards > 0
      ? `No reviews yet today — ${cards} ${cards === 1 ? "card is" : "cards are"} waiting. It only takes a few minutes.`
      : "Nothing studied yet today — lessons or test questions are waiting. It only takes a few minutes.";
  return { title: "Clueless · Not reviewed today", body, url: cards > 0 ? "/review" : "/" };
}
