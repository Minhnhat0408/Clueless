// Cron Triggers (wrangler.jsonc `triggers.crons`, all UTC). JST = UTC+9, no DST:
//   0 0 * * 1-5   → 09:00 JST Mon–Fri  morning summary
//   0 12 * * 1-5  → 21:00 JST Mon–Fri  evening nudge
//   0 18 * * 6    → 03:00 JST Sunday   weekly progress backup to R2
import type { ReminderKind } from "../core/reminder";
import type { Env } from "./env";
import { runBackup } from "./services/backup";
import { runReminders } from "./services/push";

export type CronJob = ReminderKind | "backup";

export const CRON_JOBS: ReadonlyMap<string, CronJob> = new Map<string, CronJob>([
  ["0 0 * * 1-5", "morning"],
  ["0 12 * * 1-5", "evening"],
  ["0 18 * * 6", "backup"],
]);

export interface CronDeps {
  runReminders: (env: Env, kind: ReminderKind, now: Date) => Promise<unknown>;
  runBackup: (env: Env, now: Date) => Promise<unknown>;
}

const defaultDeps: CronDeps = {
  runReminders: (env, kind, now) => runReminders(env, kind, now),
  runBackup,
};

/** Runs the job for `cron`. `now` should be the trigger's scheduledTime so a delayed run keeps its study day. */
export async function handleScheduled(cron: string, env: Env, now: Date, deps: CronDeps = defaultDeps): Promise<void> {
  const job = CRON_JOBS.get(cron);
  if (!job) {
    console.warn(`cron: no job for "${cron}"`);
    return;
  }
  if (job === "backup") await deps.runBackup(env, now);
  else await deps.runReminders(env, job, now);
}

export const scheduled: ExportedHandlerScheduledHandler<Env> = (controller, env, ctx) => {
  ctx.waitUntil(handleScheduled(controller.cron, env, new Date(controller.scheduledTime)));
};
