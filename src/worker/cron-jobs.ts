// Cron Trigger → job map. Kept free of Workers imports so the node test project can check it
// against wrangler.jsonc `triggers.crons` (test/core/cron-config.test.ts): the two must list the same strings.
//
// Cloudflare cron numbers weekdays 1 = Sunday … 7 = Saturday (not 0 = Sunday), so weekdays are
// always written as names here. All times UTC; JST = UTC+9, no DST:
//   0 0 * * mon-fri   → 09:00 JST Mon–Fri  morning summary
//   0 12 * * mon-fri  → 21:00 JST Mon–Fri  evening nudge
//   0 18 * * sat      → 03:00 JST Sunday   weekly progress backup to R2
import type { ReminderKind } from "../core/reminder";

export type CronJob = ReminderKind | "backup";

export const CRON_JOBS: ReadonlyMap<string, CronJob> = new Map<string, CronJob>([
  ["0 0 * * mon-fri", "morning"],
  ["0 12 * * mon-fri", "evening"],
  ["0 18 * * sat", "backup"],
]);
