// Web Push reminder content (FR11, FR13, FR14). Pure: the cron gathers the plan, this decides what to say.
import type { TodayPlan } from "./types";

export type ReminderKind = "morning" | "evening";

export interface Reminder {
  title: string;
  body: string;
  /** Where a tap on the notification takes the user (same-origin path). */
  url: string;
}

export const RUNWAY_WARNING = "Sắp hết bài — bảo Claude soạn đợt mới";

/** Saturday/Sunday by the calendar weekday of a `YYYY-MM-DD` study day (study days are JST dates). */
export function isWeekendDay(day: string): boolean {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6;
}

/**
 * The notification to send, or null to stay silent.
 *
 * - Weekends: always silent (weekdays-only study, FR6).
 * - morning: "Hôm nay: N thẻ · M câu test · bài: <titles>" (+ the runway warning when a domain runs low).
 *   N = reviews actually allowed today (due, capped). Silent when there is nothing at all to say.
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
    const lowRunway = plan.lowRunway.length > 0;
    if (!hasWork && !lowRunway) return null;
    const parts = [`${cards} thẻ`, `${tests} câu test`];
    if (lessons.length > 0) parts.push(`bài: ${lessons.join(", ")}`);
    const lines = [`Hôm nay: ${parts.join(" · ")}`];
    if (lowRunway) lines.push(RUNWAY_WARNING);
    return { title: "Clueless · Hôm nay học gì", body: lines.join("\n"), url: "/" };
  }

  if (reviewsDoneToday > 0 || plan.busy || !hasWork) return null;
  const body =
    cards > 0
      ? `Hôm nay chưa ôn thẻ nào — còn ${cards} thẻ đang chờ. Vài phút thôi!`
      : "Hôm nay chưa học gì — còn bài/test đang chờ. Vài phút thôi!";
  return { title: "Clueless · Chưa ôn hôm nay", body, url: cards > 0 ? "/review" : "/" };
}
