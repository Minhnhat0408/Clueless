import { Hono } from "hono";
import { accessAuth } from "./auth";
import type { AppEnv } from "./env";
import api from "./routes";

const app = new Hono<AppEnv>();

// Public: health check, and the login landing route. Access intercepts /api/login at
// the edge when the session is gone; once the user is through, bounce them to the app.
app.get("/api/health", (c) => c.json({ ok: true }));
app.get("/api/login", (c) => c.redirect("/", 302));

// Everything else under /api requires a valid Cloudflare Access identity.
app.use("/api/*", accessAuth());

app.get("/api/me", (c) => c.json({ userId: c.var.userId, email: c.var.email }));
app.route("/api", api);

app.notFound((c) => c.json({ error: "Not found" }, 404));

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Internal error" }, 500);
});

export default app;
