import { Hono } from "hono";
import { scheduled } from "./cron";
import type { AppEnv } from "./env";
import mcp from "./mcp";
import api from "./routes";

const app = new Hono<AppEnv>();

// Public: health check, and the login landing route. Access intercepts /api/login at
// the edge when the session is gone; once the user is through, bounce them to the app.
app.get("/api/health", (c) => c.json({ ok: true }));
app.get("/api/login", (c) => c.redirect("/", 302));

// Every other /api route lives on the `api` sub-app, which installs accessAuth() itself,
// so auth does not depend on registration order. Add protected routes in routes.ts only.
app.route("/api", api);

// The MCP endpoint for the user's own AI. A sibling of /api with its own csrf() and accessAuth() (mcp/index.ts).
app.route("/mcp", mcp);

app.notFound((c) => c.json({ error: "Not found" }, 404));

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Internal error" }, 500);
});

/**
 * Module Worker default export: the Hono app itself (its `fetch` serves HTTP; worker tests also use
 * `app.request` / `app.routes`) with the Cron Trigger handler attached as `scheduled` (cron.ts).
 */
export default Object.assign(app, { scheduled });
