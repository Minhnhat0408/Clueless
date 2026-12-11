import { Hono, type Context } from "hono";
import { z } from "zod";
import { accessAuth } from "./auth";
import type { AppEnv } from "./env";
import { ApiError, badRequest } from "./services/errors";
import { completeTopic, getTopic, startTopic } from "./services/lessons";
import { flagCard, getReviewQueue, submitReview } from "./services/review";
import { getSettings, updateSettings } from "./services/settings";
import { getToday, setBusy } from "./services/today";

/** Authenticated API, mounted at /api. Guarded here (exactly once) so every route below requires Access. */
const api = new Hono<AppEnv>();
api.use("*", accessAuth());

api.get("/me", (c) => c.json({ userId: c.var.userId, email: c.var.email }));

const upTo = (max: number) => z.int().min(0).max(max);
const SettingsPatch = z
  .strictObject({
    newCardsPerDay: upTo(100),
    maxReviewsPerDay: upTo(1000),
    testSize: upTo(50),
    backlogPause: upTo(5000),
  })
  .partial();
const StartBody = z.strictObject({ preAnswers: z.array(z.string().max(5000)).max(10) });
const QueueQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) });
const ReviewBody = z.strictObject({
  clientReviewId: z.string().min(8).max(64),
  cardId: z.string().min(1).max(200),
  rating: z.literal([1, 2, 3, 4]),
  durationMs: z.int().min(0).max(3_600_000),
});
const FlagBody = z.strictObject({ reason: z.string().trim().min(1).max(500) });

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

api.get("/settings", async (c) => c.json(await getSettings(c.env.DB, c.var.userId)));

api.put("/settings", async (c) => {
  const patch = await parseBody(c, SettingsPatch);
  return c.json(await updateSettings(c.env.DB, c.var.userId, patch));
});

api.get("/today", async (c) => c.json(await getToday(c.env.DB, c.var.userId, new Date())));

api.post("/today/busy", async (c) => {
  await setBusy(c.env.DB, c.var.userId, new Date());
  return c.json({ ok: true });
});

api.get("/topics/:id", async (c) => c.json(await getTopic(c.env.DB, c.var.userId, c.req.param("id"))));

api.post("/topics/:id/start", async (c) => {
  const { preAnswers } = await parseBody(c, StartBody);
  return c.json(await startTopic(c.env.DB, c.var.userId, c.req.param("id"), preAnswers, new Date()));
});

api.post("/topics/:id/complete", async (c) =>
  c.json(await completeTopic(c.env.DB, c.var.userId, c.req.param("id"), new Date())),
);

api.get("/review/queue", async (c) => {
  const parsed = QueueQuery.safeParse(c.req.query());
  if (!parsed.success) throw badRequest(`invalid query: ${z.prettifyError(parsed.error)}`);
  return c.json(await getReviewQueue(c.env.DB, c.var.userId, new Date(), parsed.data.limit));
});

api.post("/review", async (c) => {
  const body = await parseBody(c, ReviewBody);
  return c.json(await submitReview(c.env.DB, c.var.userId, body, new Date()));
});

api.post("/cards/:id/flag", async (c) => {
  const { reason } = await parseBody(c, FlagBody);
  await flagCard(c.env.DB, c.var.userId, c.req.param("id"), reason, new Date());
  return c.json({ ok: true });
});

api.onError((err, c) => {
  if (err instanceof ApiError) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: "Internal error" }, 500);
});

export default api;
