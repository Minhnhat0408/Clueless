// Web Push (FR11): subscription storage + the weekday reminder run behind the Cron Triggers.
import { buildPushPayload } from "@block65/webcrypto-web-push";
import { drizzle } from "drizzle-orm/d1";
import { and, eq } from "drizzle-orm";
import { studyDay } from "../../core/day";
import { buildReminder, isWeekendDay, type Reminder, type ReminderKind } from "../../core/reminder";
import { pushSubscriptions } from "../db/schema";
import { type Env, isConfigured } from "../env";
import { getReminderPlan } from "./today";

export type PushEnv = Pick<Env, "DB" | "VAPID_PUBLIC_KEY" | "VAPID_PRIVATE_KEY" | "VAPID_SUBJECT">;

export interface StoredSubscription {
  id: number;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** JSON the service worker's `push` handler receives. */
export interface PushPayload extends Reminder {
  kind: ReminderKind;
}

/** Delivers one payload to one subscription; resolves with the push service's HTTP status, throws on network errors. */
export type PushSender = (env: PushEnv, sub: StoredSubscription, payload: PushPayload) => Promise<{ status: number }>;

export interface ReminderRunSummary {
  /** Users with at least one subscription. */
  users: number;
  /** (user, kind, day) slots this run claimed in notification_log. */
  claimed: number;
  sent: number;
  failed: number;
  removed: number;
}

/** Consecutive non-"gone" failures after which a subscription is dropped. */
export const MAX_FAIL_COUNT = 5;

/** How long the push service may hold an undelivered reminder (phone offline / dozing). */
const TTL_SECONDS: Record<ReminderKind, number> = { morning: 6 * 3600, evening: 3 * 3600 };

/**
 * Push services a browser subscription may point at (FR11). Anything else is refused at subscribe time, so
 * the cron never POSTs to an arbitrary host. `.suffix` entries match subdomains only (leading dot).
 */
const PUSH_HOSTS = ["fcm.googleapis.com", ".push.apple.com", ".push.services.mozilla.com", ".notify.windows.com"];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOSTS.some((h) => (h.startsWith(".") ? host.endsWith(h) && host.length > h.length : host === h));
}

export function vapidConfigured(env: PushEnv): boolean {
  return isConfigured(env.VAPID_PUBLIC_KEY) && isConfigured(env.VAPID_PRIVATE_KEY) && isConfigured(env.VAPID_SUBJECT);
}

// ---------------------------------------------------------------------------------------------------------
// Subscriptions (API)
// ---------------------------------------------------------------------------------------------------------

/** Upsert by endpoint: a browser's endpoint belongs to whoever subscribed it last; keys refresh, failures reset. */
export async function savePushSubscription(
  db: D1Database,
  userId: number,
  sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  now: Date,
): Promise<void> {
  const { endpoint, keys } = sub;
  await drizzle(db)
    .insert(pushSubscriptions)
    .values({ userId, endpoint, p256dh: keys.p256dh, auth: keys.auth, createdAt: now.toISOString(), failCount: 0 })
    .onConflictDoUpdate({
      target: pushSubscriptions.endpoint,
      set: { userId, p256dh: keys.p256dh, auth: keys.auth, failCount: 0 },
    });
}

/** Deletes the endpoint only if the caller owns it (no-op otherwise). */
export async function deletePushSubscription(db: D1Database, userId: number, endpoint: string): Promise<void> {
  await drizzle(db)
    .delete(pushSubscriptions)
    .where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.userId, userId)));
}

// ---------------------------------------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------------------------------------

/** Encrypts (aes128gcm, RFC 8291) + signs (VAPID, RFC 8292) with Web Crypto and POSTs to the push service. */
export const realSend: PushSender = async (env, sub, payload) => {
  const request = await buildPushPayload(
    {
      data: { ...payload },
      options: { ttl: TTL_SECONDS[payload.kind], topic: payload.kind, urgency: "normal" },
    },
    { endpoint: sub.endpoint, expirationTime: null, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY },
  );
  const res = await fetch(sub.endpoint, request);
  // Only the status matters; release the body so the connection is not held until GC.
  await res.body?.cancel().catch(() => {});
  return { status: res.status };
};

/**
 * One cron run of `kind` (FR11). For every user with a subscription: plan today read-only
 * (getReminderPlan: the same plan GET /api/today would show, without its new-card top-up), build the reminder, and — only if there is one — claim (user, kind, study day) in
 * notification_log with INSERT OR IGNORE. Only the run whose insert changed a row sends, so cron retries or
 * overlapping runs never deliver twice. Per-subscription outcome: 404/410 → deleted; other failure →
 * fail_count + 1 (deleted at MAX_FAIL_COUNT); success → fail_count reset. Never throws for one bad
 * user/subscription.
 */
export async function runReminders(
  env: PushEnv,
  kind: ReminderKind,
  now: Date,
  send: PushSender = realSend,
): Promise<ReminderRunSummary> {
  const summary: ReminderRunSummary = { users: 0, claimed: 0, sent: 0, failed: 0, removed: 0 };
  const day = studyDay(now);
  const isWeekend = isWeekendDay(day);
  if (isWeekend) {
    console.log(`push ${kind} ${day}: weekend, skipped`);
    return summary;
  }
  if (!vapidConfigured(env)) {
    // Checked before claiming anything: a config gap must not burn the day's slot or count as subscription failures.
    console.error(`push ${kind} ${day}: VAPID_* not configured, skipped`);
    return summary;
  }

  const { results: userRows } = await env.DB.prepare(
    "SELECT DISTINCT user_id FROM push_subscriptions ORDER BY user_id",
  ).all<{ user_id: number }>();
  summary.users = userRows.length;

  for (const { user_id: userId } of userRows) {
    try {
      await remindUser(env, kind, now, day, isWeekend, userId, send, summary);
    } catch (err) {
      console.error(`push ${kind} ${day}: user ${userId} failed`, err);
    }
  }
  console.log(
    `push ${kind} ${day}: users=${summary.users} claimed=${summary.claimed} sent=${summary.sent} failed=${summary.failed} removed=${summary.removed}`,
  );
  return summary;
}

async function remindUser(
  env: PushEnv,
  kind: ReminderKind,
  now: Date,
  day: string,
  isWeekend: boolean,
  userId: number,
  send: PushSender,
  summary: ReminderRunSummary,
): Promise<void> {
  // Read-only, one D1 batch: the cron never introduces cards (the user may still mark the day busy).
  const { plan, reviewsDoneToday } = await getReminderPlan(env.DB, userId, now);
  const reminder = buildReminder(kind, plan, isWeekend, reviewsDoneToday);
  if (!reminder) return; // nothing to say: leave the slot unclaimed

  const claim = await env.DB.prepare(
    "INSERT OR IGNORE INTO notification_log (user_id, kind, study_day, sent_at) VALUES (?, ?, ?, ?)",
  )
    .bind(userId, kind, day, now.toISOString())
    .run();
  if (claim.meta.changes !== 1) return; // already sent (or being sent) for this day
  summary.claimed++;

  const subs = await drizzle(env.DB)
    .select({
      id: pushSubscriptions.id,
      endpoint: pushSubscriptions.endpoint,
      p256dh: pushSubscriptions.p256dh,
      auth: pushSubscriptions.auth,
    })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.userId, userId));

  const payload: PushPayload = { kind, ...reminder };
  for (const sub of subs) {
    let status: number | null = null;
    try {
      status = (await send(env, sub, payload)).status;
    } catch (err) {
      console.error(`push ${kind}: send to subscription ${sub.id} threw`, err);
    }
    await recordOutcome(env.DB, sub.id, status, summary);
  }
}

async function recordOutcome(db: D1Database, id: number, status: number | null, summary: ReminderRunSummary) {
  if (status !== null && status >= 200 && status < 300) {
    summary.sent++;
    await db.prepare("UPDATE push_subscriptions SET fail_count = 0 WHERE id = ? AND fail_count <> 0").bind(id).run();
    return;
  }
  summary.failed++;
  if (status === 404 || status === 410) {
    // The push service says this subscription is gone for good.
    await db.prepare("DELETE FROM push_subscriptions WHERE id = ?").bind(id).run();
    summary.removed++;
    return;
  }
  const [, deleted] = await db.batch([
    db.prepare("UPDATE push_subscriptions SET fail_count = fail_count + 1 WHERE id = ?").bind(id),
    db.prepare("DELETE FROM push_subscriptions WHERE id = ? AND fail_count >= ?").bind(id, MAX_FAIL_COUNT),
  ]);
  if (deleted.meta.changes > 0) summary.removed++;
}
