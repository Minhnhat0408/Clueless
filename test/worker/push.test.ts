import { createExecutionContext, createScheduledController, env, waitOnExecutionContext } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ContentBundle } from "../../src/content/schema";
import { toSeedSql } from "../../src/content/sql";
import { studyDay } from "../../src/core/day";
import { isWeekendDay } from "../../src/core/reminder";
import { handleScheduled } from "../../src/worker/cron";
import app from "../../src/worker/index";
import {
  type PushPayload,
  type PushSender,
  realSend,
  runReminders,
  type StoredSubscription,
} from "../../src/worker/services/push";

// ---------------------------------------------------------------------------
// Fixture: one track with one topic, so Today always has a lesson to mention.
// ---------------------------------------------------------------------------

const BUNDLE: ContentBundle = {
  tracks: [{ id: "tech", name: "Tech", lessonsPerDay: 1, order: 0 }],
  domains: [{ id: "be", track: "tech", name: "Backend", order: 1 }],
  topics: [
    {
      id: "ta",
      domain: "be",
      title: "HTTP caching",
      order: 1,
      sources: ["https://example.com"],
      preQuestions: ["Why?"],
      lessonMd: "# L",
    },
  ],
  cards: [],
  questions: [],
};

/** 09:00 JST Friday 2026-12-11 (the morning cron's slot). */
const MORNING = new Date("2026-12-11T00:00:00Z");
/** 21:00 JST Friday 2026-12-11 (the evening cron's slot). */
const EVENING = new Date("2026-12-11T12:00:00Z");
/** 09:00 JST Saturday 2026-12-12. */
const SATURDAY = new Date("2026-12-12T00:00:00Z");

const VAPID = { VAPID_PUBLIC_KEY: "test-public", VAPID_PRIVATE_KEY: "test-private", VAPID_SUBJECT: "mailto:t@example.com" };
const pushEnv = (extra: Record<string, string> = {}) => ({ ...env, ...VAPID, ...extra });

const A = "a@x";
const B = "b@x";

function call(path: string, init: RequestInit = {}, email = A, extra: Record<string, string> = {}) {
  return app.request(path, init, { ...env, ...VAPID, DEV_BYPASS_AUTH: "1", DEV_USER_EMAIL: email, ...extra });
}

const send = (method: "POST" | "DELETE", path: string, body: unknown, email = A) =>
  call(path, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, email);

async function userId(email: string): Promise<number> {
  const res = await call("/api/me", {}, email);
  return ((await res.json()) as { userId: number }).userId;
}

async function count(sql: string, ...binds: unknown[]): Promise<number> {
  const row = await env.DB.prepare(sql).bind(...binds).first<{ n: number }>();
  return row!.n;
}

// Valid-looking base64url key material (shape only; the stub sender never encrypts).
const P256DH = `B${"A".repeat(86)}`;
const AUTH = "AAAAAAAAAAAAAAAAAAAAAA";
const sub = (n: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${n}`, keys: { p256dh: P256DH, auth: AUTH } });

async function subscribe(email: string, n: number) {
  const res = await send("POST", "/api/push/subscribe", sub(n), email);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ ok: true });
}

/** Stub sender: records each call and answers with `status(endpoint)` (or throws if it returns an Error). */
function stubSender(status: (endpoint: string) => number | Error = () => 201) {
  const calls: { endpoint: string; payload: PushPayload }[] = [];
  const fn: PushSender = async (_env, s: StoredSubscription, payload) => {
    calls.push({ endpoint: s.endpoint, payload });
    const r = status(s.endpoint);
    if (r instanceof Error) throw r;
    return { status: r };
  };
  return { fn, calls };
}

beforeEach(async () => {
  const tables = [
    "tracks",
    "domains",
    "topics",
    "cards",
    "questions",
    "users",
    "topic_progress",
    "card_state",
    "review_log",
    "settings",
    "day_flags",
    "push_subscriptions",
    "notification_log",
  ];
  await env.DB.batch(tables.map((t) => env.DB.prepare(`DELETE FROM ${t}`)));
  await env.DB.batch(toSeedSql(BUNDLE, 1).map((s) => env.DB.prepare(s)));
});

afterEach(() => {
  vi.restoreAllMocks();
});

it("fixture instants are JST weekdays / weekend as intended", () => {
  expect(studyDay(MORNING)).toBe("2026-12-11");
  expect(studyDay(EVENING)).toBe("2026-12-11");
  expect(isWeekendDay(studyDay(MORNING))).toBe(false);
  expect(isWeekendDay(studyDay(SATURDAY))).toBe(true);
});

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

describe("GET /api/push/key", () => {
  it("returns the VAPID public key", async () => {
    const res = await call("/api/push/key");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ publicKey: "test-public" });
  });

  it("answers 500 push_config when the key is not configured", async () => {
    const res = await call("/api/push/key", {}, A, { VAPID_PUBLIC_KEY: "" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "push_config" });
  });

  it("treats the wrangler.jsonc placeholder as unconfigured (never hands '<set-at-deploy>' to the browser)", async () => {
    const res = await call("/api/push/key", {}, A, { VAPID_PUBLIC_KEY: "<set-at-deploy>" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "push_config" });
  });

  it("requires Access like every other /api route", async () => {
    const res = await app.request("/api/push/key", {}, { ...env, ...VAPID, DEV_BYPASS_AUTH: "", ACCESS_AUD: "a", ACCESS_TEAM: "t" });
    expect(res.status).toBe(401);
  });
});

describe("POST /api/push/subscribe", () => {
  it("stores the subscription for the caller", async () => {
    await subscribe(A, 1);
    const row = await env.DB.prepare("SELECT user_id, endpoint, p256dh, auth, fail_count FROM push_subscriptions").first();
    expect(row).toEqual({ user_id: await userId(A), endpoint: sub(1).endpoint, p256dh: P256DH, auth: AUTH, fail_count: 0 });
  });

  it("upserts by endpoint: re-assigns the owner, refreshes keys and resets fail_count", async () => {
    await subscribe(A, 1);
    await env.DB.prepare("UPDATE push_subscriptions SET fail_count = 3").run();
    const res = await send("POST", "/api/push/subscribe", { ...sub(1), keys: { p256dh: P256DH.replace("A", "Q"), auth: "BBBBBBBBBBBBBBBBBBBBBB" } }, B);
    expect(res.status).toBe(200);
    const rows = (await env.DB.prepare("SELECT user_id, p256dh, auth, fail_count FROM push_subscriptions").all()).results;
    expect(rows).toEqual([{ user_id: await userId(B), p256dh: P256DH.replace("A", "Q"), auth: "BBBBBBBBBBBBBBBBBBBBBB", fail_count: 0 }]);
  });

  it.each([
    ["non-https endpoint", { ...sub(1), endpoint: "http://push.example.com/x" }],
    ["not a URL", { ...sub(1), endpoint: "nope" }],
    ["endpoint too long", { ...sub(1), endpoint: `https://push.example.com/${"x".repeat(1000)}` }],
    ["missing keys", { endpoint: sub(1).endpoint }],
    ["p256dh not base64url", { ...sub(1), keys: { p256dh: "abc+/=", auth: AUTH } }],
    ["empty auth", { ...sub(1), keys: { p256dh: P256DH, auth: "" } }],
  ])("rejects %s with 400", async (_label, body) => {
    const res = await send("POST", "/api/push/subscribe", body);
    expect(res.status).toBe(400);
    expect(await count("SELECT COUNT(*) AS n FROM push_subscriptions")).toBe(0);
  });
});

describe("POST /api/push/subscribe endpoint allowlist", () => {
  const withEndpoint = (endpoint: string) => send("POST", "/api/push/subscribe", { ...sub(1), endpoint });

  it.each([
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://web.push.apple.com/QGx",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAA",
    "https://wns2-par02p.notify.windows.com/w/?token=x",
  ])("accepts a known push service: %s", async (endpoint) => {
    expect((await withEndpoint(endpoint)).status).toBe(200);
  });

  it.each([
    "https://push.example.com/send/1",
    "https://evilpush.apple.com/x", // suffix without the dot
    "https://fcm.googleapis.com.evil.example/x",
    "https://169.254.169.254/latest",
    "https://fcm.googleapis.com:8443/fcm/send/x",
    "http://fcm.googleapis.com/fcm/send/x",
  ])("rejects anything else with 400: %s", async (endpoint) => {
    const res = await withEndpoint(endpoint);
    expect(res.status).toBe(400);
    expect(await count("SELECT COUNT(*) AS n FROM push_subscriptions")).toBe(0);
  });
});

describe("DELETE /api/push/subscribe", () => {
  it("deletes the caller's own subscription", async () => {
    await subscribe(A, 1);
    const res = await send("DELETE", "/api/push/subscribe", { endpoint: sub(1).endpoint });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await count("SELECT COUNT(*) AS n FROM push_subscriptions")).toBe(0);
  });

  it("never deletes another user's subscription", async () => {
    await subscribe(A, 1);
    const res = await send("DELETE", "/api/push/subscribe", { endpoint: sub(1).endpoint }, B);
    expect(res.status).toBe(200);
    expect(await count("SELECT COUNT(*) AS n FROM push_subscriptions")).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// runReminders
// ---------------------------------------------------------------------------

describe("runReminders", () => {
  it("morning: sends today's summary once per (user, kind, day), even when run twice", async () => {
    await subscribe(A, 1);
    const s = stubSender();
    await runReminders(pushEnv(), "morning", MORNING, s.fn);
    await runReminders(pushEnv(), "morning", new Date(MORNING.getTime() + 60_000), s.fn);

    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].payload.kind).toBe("morning");
    expect(s.calls[0].payload.url).toBe("/");
    expect(s.calls[0].payload.body).toContain("bài: HTTP caching");
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM notification_log WHERE user_id = ? AND kind = 'morning' AND study_day = '2026-12-11'",
        await userId(A),
      ),
    ).toBe(1);
  });

  it("sends to every subscription of the user, and the next day again", async () => {
    await subscribe(A, 1);
    await subscribe(A, 2);
    const s = stubSender();
    await runReminders(pushEnv(), "morning", MORNING, s.fn);
    expect(s.calls.map((c) => c.endpoint).sort()).toEqual([sub(1).endpoint, sub(2).endpoint]);
    await runReminders(pushEnv(), "morning", new Date("2026-12-14T00:00:00Z"), s.fn); // Monday
    expect(s.calls).toHaveLength(4);
  });

  it("skips users without subscriptions", async () => {
    await userId(B); // user exists, never subscribed
    const s = stubSender();
    await runReminders(pushEnv(), "morning", MORNING, s.fn);
    expect(s.calls).toHaveLength(0);
    expect(await count("SELECT COUNT(*) AS n FROM notification_log")).toBe(0);
  });

  it("sends nothing on a JST weekend", async () => {
    await subscribe(A, 1);
    const s = stubSender();
    await runReminders(pushEnv(), "morning", SATURDAY, s.fn);
    expect(s.calls).toHaveLength(0);
  });

  it("sends nothing (and claims nothing) when VAPID is not configured", async () => {
    await subscribe(A, 1);
    const s = stubSender();
    await runReminders(pushEnv({ VAPID_PRIVATE_KEY: "" }), "morning", MORNING, s.fn);
    expect(s.calls).toHaveLength(0);
    expect(await count("SELECT COUNT(*) AS n FROM notification_log")).toBe(0);
  });

  it("sends nothing when a VAPID value is still the wrangler.jsonc placeholder", async () => {
    await subscribe(A, 1);
    const s = stubSender();
    await runReminders(pushEnv({ VAPID_PUBLIC_KEY: "<set-at-deploy>" }), "morning", MORNING, s.fn);
    expect(s.calls).toHaveLength(0);
    expect(await count("SELECT COUNT(*) AS n FROM notification_log")).toBe(0);
  });

  it("evening: nudges when nothing was reviewed today, once", async () => {
    await subscribe(A, 1);
    const s = stubSender();
    await runReminders(pushEnv(), "evening", EVENING, s.fn);
    await runReminders(pushEnv(), "evening", EVENING, s.fn);
    expect(s.calls).toHaveLength(1);
    expect(s.calls[0].payload.kind).toBe("evening");
  });

  it("evening: silent after a review today, without burning the slot", async () => {
    await subscribe(A, 1);
    await env.DB.prepare(
      "INSERT INTO review_log (user_id, client_review_id, card_id, rating, reviewed_at, study_day) VALUES (?, 'r-00000001', 'c1', 3, ?, '2026-12-11')",
    )
      .bind(await userId(A), "2026-12-11T10:00:00.000Z")
      .run();
    const s = stubSender();
    await runReminders(pushEnv(), "evening", EVENING, s.fn);
    expect(s.calls).toHaveLength(0);
    expect(await count("SELECT COUNT(*) AS n FROM notification_log")).toBe(0);
  });

  it("evening: silent on a busy day", async () => {
    await subscribe(A, 1);
    await env.DB.prepare("INSERT INTO day_flags (user_id, study_day, busy) VALUES (?, '2026-12-11', 1)").bind(await userId(A)).run();
    const s = stubSender();
    await runReminders(pushEnv(), "evening", EVENING, s.fn);
    expect(s.calls).toHaveLength(0);
  });

  it("deletes subscriptions the push service reports gone (404/410)", async () => {
    await subscribe(A, 1);
    await subscribe(A, 2);
    await subscribe(A, 3);
    const s = stubSender((e) => (e.endsWith("/1") ? 404 : e.endsWith("/2") ? 410 : 201));
    await runReminders(pushEnv(), "morning", MORNING, s.fn);
    expect(s.calls).toHaveLength(3);
    const left = (await env.DB.prepare("SELECT endpoint FROM push_subscriptions").all<{ endpoint: string }>()).results;
    expect(left.map((r) => r.endpoint)).toEqual([sub(3).endpoint]);
  });

  it("counts other failures (status or thrown) without stopping the other subscriptions", async () => {
    await subscribe(A, 1);
    await subscribe(A, 2);
    await subscribe(A, 3);
    const s = stubSender((e) => (e.endsWith("/1") ? 500 : e.endsWith("/2") ? new Error("network down") : 201));
    await expect(runReminders(pushEnv(), "morning", MORNING, s.fn)).resolves.toBeDefined();
    expect(s.calls).toHaveLength(3);
    const rows = (
      await env.DB.prepare("SELECT endpoint, fail_count FROM push_subscriptions ORDER BY endpoint").all<{
        endpoint: string;
        fail_count: number;
      }>()
    ).results;
    expect(rows).toEqual([
      { endpoint: sub(1).endpoint, fail_count: 1 },
      { endpoint: sub(2).endpoint, fail_count: 1 },
      { endpoint: sub(3).endpoint, fail_count: 0 },
    ]);
  });

  it("deletes a subscription on its 5th consecutive failure; a success resets the count", async () => {
    await subscribe(A, 1);
    await subscribe(A, 2);
    await env.DB.prepare("UPDATE push_subscriptions SET fail_count = 4").run();
    const s = stubSender((e) => (e.endsWith("/1") ? 503 : 201));
    await runReminders(pushEnv(), "morning", MORNING, s.fn);
    const rows = (await env.DB.prepare("SELECT endpoint, fail_count FROM push_subscriptions").all()).results;
    expect(rows).toEqual([{ endpoint: sub(2).endpoint, fail_count: 0 }]);
  });

  it("one user's failure does not stop another user's reminder", async () => {
    await subscribe(A, 1);
    await subscribe(B, 2);
    const s = stubSender((e) => (e.endsWith("/1") ? new Error("boom") : 201));
    await runReminders(pushEnv(), "morning", MORNING, s.fn);
    expect(s.calls.map((c) => c.endpoint).sort()).toEqual([sub(1).endpoint, sub(2).endpoint]);
    expect(await count("SELECT COUNT(*) AS n FROM notification_log")).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// Real sender (Web Crypto inside workerd) with fetch stubbed
// ---------------------------------------------------------------------------

describe("realSend", () => {
  const b64url = (buf: ArrayBuffer | Uint8Array) => {
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  };

  it("encrypts the payload and POSTs it to the endpoint with VAPID auth and a long TTL", async () => {
    const vapid = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const vapidPublic = b64url((await crypto.subtle.exportKey("raw", vapid.publicKey)) as ArrayBuffer);
    const vapidPrivate = ((await crypto.subtle.exportKey("jwk", vapid.privateKey)) as JsonWebKey).d!;
    const client = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const p256dh = b64url((await crypto.subtle.exportKey("raw", client.publicKey)) as ArrayBuffer);
    const auth = b64url(crypto.getRandomValues(new Uint8Array(16)));

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 201 }));
    const res = await realSend(
      { ...env, VAPID_PUBLIC_KEY: vapidPublic, VAPID_PRIVATE_KEY: vapidPrivate, VAPID_SUBJECT: "mailto:t@example.com" },
      { id: 1, endpoint: "https://push.example.com/send/1", p256dh, auth },
      { kind: "morning", title: "T", body: "B", url: "/" },
    );

    expect(res.status).toBe(201);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://push.example.com/send/1");
    expect(init.method?.toUpperCase()).toBe("POST");
    const headers = new Headers(init.headers);
    expect(headers.get("authorization")).toMatch(/^vapid t=.+, k=.+$/);
    expect(headers.get("content-encoding")).toBe("aes128gcm");
    expect(Number(headers.get("ttl"))).toBeGreaterThanOrEqual(3600);
  });

  it("releases the push service's response body", async () => {
    const vapid = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const client = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    const response = new Response("push service says hi", { status: 400 });
    const cancel = vi.spyOn(response.body!, "cancel");
    vi.spyOn(globalThis, "fetch").mockResolvedValue(response);
    const res = await realSend(
      {
        ...env,
        VAPID_PUBLIC_KEY: b64url((await crypto.subtle.exportKey("raw", vapid.publicKey)) as ArrayBuffer),
        VAPID_PRIVATE_KEY: ((await crypto.subtle.exportKey("jwk", vapid.privateKey)) as JsonWebKey).d!,
        VAPID_SUBJECT: "mailto:t@example.com",
      },
      {
        id: 1,
        endpoint: "https://fcm.googleapis.com/fcm/send/1",
        p256dh: b64url((await crypto.subtle.exportKey("raw", client.publicKey)) as ArrayBuffer),
        auth: b64url(crypto.getRandomValues(new Uint8Array(16))),
      },
      { kind: "evening", title: "T", body: "B", url: "/" },
    );
    expect(res.status).toBe(400);
    expect(cancel).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Cron mapping
// ---------------------------------------------------------------------------

describe("handleScheduled", () => {
  const jobs = () => ({
    runReminders: vi.fn(async () => ({ users: 0, claimed: 0, sent: 0, failed: 0, removed: 0 })),
    runBackup: vi.fn(async () => ({ key: "backups/x.json", deleted: [] as string[] })),
  });
  const now = new Date("2026-12-12T18:00:00Z");

  it.each([
    ["0 0 * * mon-fri", "morning"],
    ["0 12 * * mon-fri", "evening"],
  ] as const)("%s → %s reminders", async (cron, kind) => {
    const j = jobs();
    await handleScheduled(cron, pushEnv(), now, j);
    expect(j.runReminders).toHaveBeenCalledWith(expect.anything(), kind, now);
    expect(j.runBackup).not.toHaveBeenCalled();
  });

  it("0 18 * * sat → weekly backup", async () => {
    const j = jobs();
    const e = pushEnv();
    await handleScheduled("0 18 * * sat", e, now, j);
    expect(j.runBackup).toHaveBeenCalledWith(e, now);
    expect(j.runReminders).not.toHaveBeenCalled();
  });

  it("the Worker's scheduled export runs the job inside ctx.waitUntil, keyed to scheduledTime", async () => {
    await subscribe(A, 1);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 201 }));
    const monday = new Date("2026-12-14T00:00:00Z");
    const ctx = createExecutionContext();
    await app.scheduled(createScheduledController({ cron: "0 0 * * mon-fri", scheduledTime: monday }), pushEnv(), ctx);
    await waitOnExecutionContext(ctx);
    // The slot is the trigger's study day (not the wall clock's); the dummy VAPID keys make the real sender
    // fail before any fetch, which is counted on the subscription instead of escaping the cron.
    const log = await env.DB.prepare("SELECT kind, study_day FROM notification_log").all();
    expect(log.results).toEqual([{ kind: "morning", study_day: "2026-12-14" }]);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await count("SELECT fail_count AS n FROM push_subscriptions")).toBe(1);
  });

  it("ignores an unknown cron without throwing", async () => {
    const j = jobs();
    await expect(handleScheduled("*/5 * * * *", pushEnv(), now, j)).resolves.toBeUndefined();
    expect(j.runReminders).not.toHaveBeenCalled();
    expect(j.runBackup).not.toHaveBeenCalled();
  });
});
