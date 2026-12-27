import type { YourCourses } from "../core/authoring";
import { Hono, type Context } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { accessAuth } from "./auth";
import {
  discardDraft,
  getAuthoredLesson,
  getAuthoring,
  publishDrafts,
  removeCourse,
  removeLesson,
  updateCourseSettings,
} from "./services/authoring";
import { getMe, setDisplayName } from "./services/account";
import {
  getCatalogCourse,
  getSeedCourses,
  joinCourse,
  leaveCourse,
  listReports,
  reportCourse,
  resolveReport,
  searchCatalog,
} from "./services/catalog";
import { type AppEnv, isConfigured } from "./env";
import { ApiError, badRequest, notFound } from "./services/errors";
import { getLibrary, getLibraryTopic, searchLibrary } from "./services/library";
import { completeTopic, getTopic, saveReanswers, startTopic } from "./services/lessons";
import { getHeatmap, getMastery, getProgress } from "./services/progress";
import { flagCard, getReviewQueue, submitReview, undoReview } from "./services/review";
import { deletePushSubscription, isAllowedPushEndpoint, savePushSubscription } from "./services/push";
import { getDomainSettings, getSettings, updateDomainSettings, updateSettings } from "./services/settings";
import { getTestToday, gradeAttempt, submitAnswer } from "./services/tests";
import { clearBusy, getToday, reviveAfterStudy, setBusy } from "./services/today";
import { getWeather } from "./services/weather";

/** Authenticated API, mounted at /api. Guarded here (exactly once) so every route below requires Access. */
const api = new Hono<AppEnv>();
// CSRF: a state-changing request a browser could send cross-site without a CORS preflight (form-style
// content type, or none) must come from this origin (Origin or Sec-Fetch-Site). JSON bodies need a preflight,
// which this API never grants. Runs before auth so a forged request never reaches a handler or upserts a user.
api.use("*", csrf());
api.use("*", accessAuth());

api.get("/me", async (c) => c.json(await getMe(c.env.DB, c.var.userId, c.var.email)));

const upTo = (max: number) => z.int().min(0).max(max);
/** User-written text may not carry C0 control characters other than tab, newline and carriage return. */
const C0_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;
const NO_CONTROL = [(s: string) => !C0_CONTROL.test(s), "control characters are not allowed"] as const;
const UserText = (max: number) => z.string().max(max).refine(...NO_CONTROL);
const SettingsPatch = z
  .strictObject({
    newCardsPerDay: upTo(100),
    maxReviewsPerDay: upTo(1000),
    testSize: upTo(50),
    backlogPause: upTo(5000),
  })
  .partial();
const DomainSettingsBody = z.strictObject({
  domains: z
    .array(z.strictObject({ id: z.string().min(1).max(100), enabled: z.boolean(), lessonsPerDay: upTo(10) }))
    .max(200)
    .refine((ds) => new Set(ds.map((d) => d.id)).size === ds.length, "duplicate domain id"),
});
const StartBody = z.strictObject({ preAnswers: z.array(UserText(5000)).max(10) });
const ReanswerBody = z.strictObject({ answers: z.array(UserText(5000)).max(10) });
const QueueQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) });
const ReviewBody = z.strictObject({
  clientReviewId: z.string().min(8).max(64),
  cardId: z.string().min(1).max(200),
  rating: z.literal([1, 2, 3, 4]),
  durationMs: z.int().min(0).max(3_600_000),
});
const UndoReviewBody = z.strictObject({ clientReviewId: z.string().min(8).max(64) });
const HeatmapQuery = z.object({ weeks: z.coerce.number().int().min(1).max(104).default(26) });
const FlagBody = z.strictObject({ reason: z.string().trim().min(1).max(500).refine(...NO_CONTROL) });
const AnswerBody = z.strictObject({
  clientAttemptId: z.string().min(8).max(64),
  questionId: z.string().min(1).max(200),
  userAnswer: UserText(5000).optional(),
  choiceIndex: z.int().min(0).optional(),
});
const GradeBody = z.strictObject({
  attemptId: z.int().min(1),
  score: z.literal([0, 1, 2, 3]),
  grader: z.enum(["self", "claude"]),
  note: UserText(1000).optional(),
});

// Web Push subscription (PushSubscription.toJSON() shape); keys are unpadded base64url.
const Base64Url = z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/, "expected base64url");
const SubscribeBody = z.object({
  endpoint: z
    .url({ protocol: /^https$/ })
    .max(1000)
    .refine(isAllowedPushEndpoint, "endpoint is not a known push service"),
  keys: z.object({ p256dh: Base64Url, auth: Base64Url }),
});
const UnsubscribeBody = z.object({ endpoint: z.string().min(1).max(1000) });
const PublishBody = z.strictObject({
  lessons: z.array(z.strictObject({ id: z.string().min(1).max(100), version: z.string().min(1).max(40) })).min(1).max(20),
});

// Course info and sharing. Lengths and characters are checked by the services; these caps only bound the input.
const ProfileBody = z.strictObject({ displayName: z.string().max(200) });
const CourseSettingsBody = z.strictObject({
  name: z.string().max(500),
  summary: z.string().max(1000),
  description: z.string().max(10_000),
  language: z.string().max(200),
  visibility: z.enum(["private", "link", "public"]),
});
const ReportBody = z.strictObject({ reason: z.string().max(2000) });
const ResolveBody = z.strictObject({ action: z.enum(["dismiss", "takedown"]) });

async function parseBody<T extends z.ZodType>(c: Context<AppEnv>, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw badRequest("invalid JSON body");
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw badRequest(`invalid body: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

api.put("/me", async (c) => {
  const { displayName } = await parseBody(c, ProfileBody);
  await setDisplayName(c.env.DB, c.var.userId, displayName);
  return c.json(await getMe(c.env.DB, c.var.userId, c.var.email));
});

// The course catalog. Joining, leaving and reporting are the user's own browser actions (never MCP tools).
api.get("/catalog", async (c) => c.json(await searchCatalog(c.env.DB, c.var.userId, c.req.query("q") ?? "")));

api.get("/catalog/:slug", async (c) => c.json(await getCatalogCourse(c.env.DB, c.var.userId, c.req.param("slug"))));

api.post("/catalog/:slug/join", async (c) => c.json(await joinCourse(c.env.DB, c.var.userId, c.req.param("slug"), new Date())));

api.post("/catalog/:slug/report", async (c) => {
  const { reason } = await parseBody(c, ReportBody);
  await reportCourse(c.env.DB, c.var.userId, c.req.param("slug"), reason, new Date());
  return c.json({ ok: true });
});

api.post("/courses/:domainId/leave", async (c) => {
  await leaveCourse(c.env.DB, c.var.userId, c.req.param("domainId"));
  return c.json({ ok: true });
});

api.get("/reports", async (c) => c.json(await listReports(c.env.DB, c.var.userId)));

api.post("/reports/:id", async (c) => {
  const { action } = await parseBody(c, ResolveBody);
  const id = Number(c.req.param("id"));
  if (!Number.isSafeInteger(id) || id < 1) throw notFound("report");
  await resolveReport(c.env.DB, c.var.userId, id, action, new Date());
  return c.json({ ok: true });
});

api.get("/settings", async (c) => c.json(await getSettings(c.env.DB, c.var.userId)));

api.put("/settings", async (c) => {
  const patch = await parseBody(c, SettingsPatch);
  return c.json(await updateSettings(c.env.DB, c.var.userId, patch));
});

api.get("/settings/domains", async (c) => c.json(await getDomainSettings(c.env.DB, c.var.userId)));

api.put("/settings/domains", async (c) => {
  const { domains } = await parseBody(c, DomainSettingsBody);
  return c.json(await updateDomainSettings(c.env.DB, c.var.userId, domains));
});

api.get("/today", async (c) => c.json(await getToday(c.env.DB, c.var.userId, new Date())));

api.post("/today/busy", async (c) => {
  await setBusy(c.env.DB, c.var.userId, new Date());
  return c.json({ ok: true });
});

api.delete("/today/busy", async (c) => {
  await clearBusy(c.env.DB, c.var.userId, new Date());
  return c.json({ ok: true });
});

api.get("/topics/:id", async (c) => c.json(await getTopic(c.env.DB, c.var.userId, c.req.param("id"))));

// Library: free reading of every live lesson. These routes only read; they never touch topic_progress.
api.get("/library", async (c) => c.json(await getLibrary(c.env.DB, c.var.userId)));

api.get("/library/search", async (c) => c.json(await searchLibrary(c.env.DB, c.var.userId, c.req.query("q") ?? "")));

api.get("/library/topics/:id", async (c) =>
  c.json(await getLibraryTopic(c.env.DB, c.var.userId, c.req.param("id"))),
);

api.post("/topics/:id/start", async (c) => {
  const { preAnswers } = await parseBody(c, StartBody);
  return c.json(await startTopic(c.env.DB, c.var.userId, c.req.param("id"), preAnswers, new Date()));
});

api.put("/topics/:id/reanswer", async (c) => {
  const { answers } = await parseBody(c, ReanswerBody);
  return c.json(await saveReanswers(c.env.DB, c.var.userId, c.req.param("id"), answers));
});

api.post("/topics/:id/complete", async (c) => {
  const now = new Date();
  const result = await completeTopic(c.env.DB, c.var.userId, c.req.param("id"), now);
  await reviveAfterStudy(c.env.DB, c.var.userId, now);
  return c.json(result);
});

api.get("/review/queue", async (c) => {
  const parsed = QueueQuery.safeParse(c.req.query());
  if (!parsed.success) throw badRequest(`invalid query: ${z.prettifyError(parsed.error)}`);
  return c.json(await getReviewQueue(c.env.DB, c.var.userId, new Date(), parsed.data.limit));
});

api.post("/review", async (c) => {
  const body = await parseBody(c, ReviewBody);
  return c.json(await submitReview(c.env.DB, c.var.userId, body, new Date()));
});

api.post("/review/undo", async (c) => {
  const { clientReviewId } = await parseBody(c, UndoReviewBody);
  return c.json(await undoReview(c.env.DB, c.var.userId, clientReviewId));
});

api.post("/cards/:id/flag", async (c) => {
  const { reason } = await parseBody(c, FlagBody);
  await flagCard(c.env.DB, c.var.userId, c.req.param("id"), reason, new Date());
  return c.json({ ok: true });
});

api.get("/test/today", async (c) => c.json(await getTestToday(c.env.DB, c.var.userId, new Date())));

api.post("/test/answer", async (c) => {
  const body = await parseBody(c, AnswerBody);
  const now = new Date();
  const result = await submitAnswer(c.env.DB, c.var.userId, body, now);
  await reviveAfterStudy(c.env.DB, c.var.userId, now);
  return c.json(result);
});

api.post("/test/grade", async (c) => {
  const body = await parseBody(c, GradeBody);
  return c.json(await gradeAttempt(c.env.DB, c.var.userId, body, new Date()));
});

api.get("/progress", async (c) => c.json(await getProgress(c.env.DB, c.var.userId, new Date())));

api.get("/progress/heatmap", async (c) => {
  const parsed = HeatmapQuery.safeParse(c.req.query());
  if (!parsed.success) throw badRequest(`invalid query: ${z.prettifyError(parsed.error)}`);
  return c.json(await getHeatmap(c.env.DB, c.var.userId, new Date(), parsed.data.weeks));
});

api.get("/progress/mastery", async (c) => c.json(await getMastery(c.env.DB, c.var.userId)));

// The sky over the well: weather at the request's IP location. Browsers may cache it for 15 minutes.
api.get("/weather", async (c) => {
  c.header("Cache-Control", "private, max-age=900");
  return c.json(await getWeather(c.req.raw.cf));
});

api.get("/push/key", (c) => {
  const publicKey = c.env.VAPID_PUBLIC_KEY;
  if (!isConfigured(publicKey)) {
    console.error("push: VAPID_PUBLIC_KEY not configured");
    return c.json({ error: "push_config" }, 500);
  }
  return c.json({ publicKey });
});

api.post("/push/subscribe", async (c) => {
  const body = await parseBody(c, SubscribeBody);
  await savePushSubscription(c.env.DB, c.var.userId, body, new Date());
  return c.json({ ok: true });
});

api.delete("/push/subscribe", async (c) => {
  const { endpoint } = await parseBody(c, UnsubscribeBody);
  await deletePushSubscription(c.env.DB, c.var.userId, endpoint);
  return c.json({ ok: true });
});

// Lessons written over MCP: reading them, and the actions only the user may take (never MCP tools).
api.get("/authoring", async (c) => {
  const [mine, seed] = await Promise.all([getAuthoring(c.env.DB, c.var.userId), getSeedCourses(c.env.DB, c.var.userId)]);
  return c.json({ ...mine, seed } satisfies YourCourses);
});

api.get("/authoring/lessons/:id", async (c) => c.json(await getAuthoredLesson(c.env.DB, c.var.userId, c.req.param("id"))));

api.post("/authoring/publish", async (c) => {
  const { lessons } = await parseBody(c, PublishBody);
  const result = await publishDrafts(c.env.DB, c.var.userId, lessons);
  return c.json(result, result.ok ? 200 : 422);
});

api.put("/authoring/courses/:id", async (c) => {
  const body = await parseBody(c, CourseSettingsBody);
  return c.json({ ok: true, ...(await updateCourseSettings(c.env.DB, c.var.userId, c.req.param("id"), body)) });
});

api.delete("/authoring/drafts/:id", async (c) => {
  await discardDraft(c.env.DB, c.var.userId, c.req.param("id"));
  return c.json({ ok: true });
});

api.delete("/authoring/lessons/:id", async (c) => {
  await removeLesson(c.env.DB, c.var.userId, c.req.param("id"));
  return c.json({ ok: true });
});

api.delete("/authoring/courses/:id", async (c) => {
  await removeCourse(c.env.DB, c.var.userId, c.req.param("id"), new Date());
  return c.json({ ok: true });
});

api.onError((err, c) => {
  if (err instanceof ApiError) return c.json({ error: err.message }, err.status);
  // csrf() throws a 403 HTTPException; keep the JSON error shape.
  if (err instanceof HTTPException && err.status === 403) return c.json({ error: "forbidden" }, 403);
  console.error(err);
  return c.json({ error: "Internal error" }, 500);
});

export default api;
