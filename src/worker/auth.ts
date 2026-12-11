import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { users } from "./db/schema";
import { type AppEnv, isConfigured } from "./env";

export async function verifyAccessJwt(
  token: string,
  opts: { jwks: JWTVerifyGetKey; aud: string; issuer: string },
): Promise<{ email: string }> {
  const { payload } = await jwtVerify(token, opts.jwks, {
    audience: opts.aud,
    issuer: opts.issuer,
    algorithms: ["RS256"],
  });
  if (typeof payload.email !== "string" || payload.email.trim() === "") {
    throw new Error("missing email claim");
  }
  return { email: payload.email };
}

// One remote JWKS per team, kept at module level so jose's key cache survives across requests.
const jwksByTeam = new Map<string, JWTVerifyGetKey>();

function jwksFor(team: string): JWTVerifyGetKey {
  let jwks = jwksByTeam.get(team);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`https://${team}.cloudflareaccess.com/cdn-cgi/access/certs`));
    jwksByTeam.set(team, jwks);
  }
  return jwks;
}

/** Returns the user's id, creating the row on first sight. Email must already be normalized. */
async function upsertUser(db: D1Database, email: string): Promise<number> {
  const orm = drizzle(db);
  await orm
    .insert(users)
    .values({ email, createdAt: new Date().toISOString() })
    .onConflictDoNothing({ target: users.email });
  const [row] = await orm.select({ id: users.id }).from(users).where(eq(users.email, email));
  return row.id;
}

export function accessAuth(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    let rawEmail: string;

    const { ACCESS_AUD: aud, ACCESS_TEAM: team } = c.env;
    // The bypass is for local dev only: any real Access config switches it off, so a stray
    // DEV_BYPASS_AUTH in production can never open the API.
    const accessConfigured = isConfigured(aud) || isConfigured(team);
    if (c.env.DEV_BYPASS_AUTH === "1" && !accessConfigured) {
      rawEmail = c.env.DEV_USER_EMAIL?.trim() || "dev@local";
    } else {
      if (!isConfigured(aud) || !isConfigured(team)) {
        console.error("auth: ACCESS_AUD / ACCESS_TEAM not configured");
        return c.json({ error: "auth_config" }, 500);
      }
      const token = c.req.header("Cf-Access-Jwt-Assertion");
      if (!token) return c.json({ error: "auth" }, 401);
      try {
        ({ email: rawEmail } = await verifyAccessJwt(token, {
          jwks: jwksFor(team),
          aud,
          issuer: `https://${team}.cloudflareaccess.com`,
        }));
      } catch (err) {
        console.warn("auth: jwt rejected:", err instanceof Error ? err.message : String(err));
        return c.json({ error: "auth" }, 401);
      }
    }

    const email = rawEmail.trim().toLowerCase();
    c.set("email", email);
    c.set("userId", await upsertUser(c.env.DB, email));
    await next();
  };
}
