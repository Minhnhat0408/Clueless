// Cron Trigger handler. The cron string → job map (and the schedule) lives in ./cron-jobs.ts.
import type { ReminderKind } from "../core/reminder";
import { CRON_JOBS } from "./cron-jobs";
import type { Env } from "./env";
import { runBackup } from "./services/backup";
import { runReminders } from "./services/push";

export { CRON_JOBS, type CronJob } from "./cron-jobs";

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
