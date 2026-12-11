import { env } from "cloudflare:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import app from "../../src/worker/index";
import { verifyAccessJwt } from "../../src/worker/auth";

const TEAM = "myteam";
const ISSUER = `https://${TEAM}.cloudflareaccess.com`;
const AUD = "test-aud";

// .dev.vars (DEV_BYPASS_AUTH=1) is loaded into test bindings, so tests that
// exercise real verification must switch the bypass off explicitly.
const realAuthEnv = (extra: Record<string, string> = {}) => ({
  ...env,
  DEV_BYPASS_AUTH: "",
  ACCESS_AUD: AUD,
  ACCESS_TEAM: TEAM,
  ...extra,
});

const bypassEnv = (extra: Record<string, string> = {}) => ({
  ...env,
  DEV_BYPASS_AUTH: "1",
  ...extra,
});

async function countUsers(email?: string) {
  const sql = email ? "SELECT COUNT(*) AS n FROM users WHERE email = ?" : "SELECT COUNT(*) AS n FROM users";
  const stmt = env.DB.prepare(sql);
  const row = await (email ? stmt.bind(email) : stmt).first<{ n: number }>();
  return row!.n;
}

beforeEach(async () => {
  await env.DB.exec("DELETE FROM users");
});

describe("accessAuth middleware", () => {
  it("rejects a request with no Access header and no bypass", async () => {
    const res = await app.request("/api/me", {}, realAuthEnv());
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "auth" });
  });

  it("rejects a garbage JWT with 401 and does not leak the reason", async () => {
    const res = await app.request(
      "/api/me",
      { headers: { "Cf-Access-Jwt-Assertion": "not-a-jwt" } },
      realAuthEnv(),
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "auth" });
  });

  it("returns 500 auth_config when ACCESS_AUD/ACCESS_TEAM are missing and not bypassing", async () => {
    const res = await app.request(
      "/api/me",
      { headers: { "Cf-Access-Jwt-Assertion": "x" } },
      realAuthEnv({ ACCESS_AUD: "", ACCESS_TEAM: "" }),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "auth_config" });
  });

  it("DEV_BYPASS_AUTH=1 passes as dev@local by default", async () => {
    const res = await app.request("/api/me", {}, bypassEnv());
    expect(res.status).toBe(200);
    const body = (await res.json()) as { email: string; userId: number };
    expect(body.email).toBe("dev@local");
    expect(body.userId).toBeGreaterThan(0);
    expect(await countUsers("dev@local")).toBe(1);
  });

  it("DEV_BYPASS_AUTH only triggers on exactly '1'", async () => {
    const res = await app.request("/api/me", {}, realAuthEnv({ DEV_BYPASS_AUTH: "true" }));
    expect(res.status).toBe(401);
  });

  it("ignores DEV_BYPASS_AUTH when ACCESS_AUD / ACCESS_TEAM are configured (production safety)", async () => {
    const res = await app.request("/api/me", {}, realAuthEnv({ DEV_BYPASS_AUTH: "1" }));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "auth" });
    // Either one alone is enough to switch the bypass off (then the half config fails closed).
    const teamOnly = await app.request("/api/me", {}, bypassEnv({ ACCESS_TEAM: TEAM, ACCESS_AUD: "" }));
    expect(teamOnly.status).toBe(500);
    expect(await teamOnly.json()).toEqual({ error: "auth_config" });
    const audOnly = await app.request("/api/me", {}, bypassEnv({ ACCESS_AUD: AUD, ACCESS_TEAM: "" }));
    expect(audOnly.status).toBe(500);
    expect(await countUsers()).toBe(0);
  });

  it("treats the wrangler.jsonc placeholder '<set-at-deploy>' as unset", async () => {
    // Without the bypass: fails closed with auth_config, never tries the placeholder team's JWKS.
    const res = await app.request(
      "/api/me",
      { headers: { "Cf-Access-Jwt-Assertion": "x" } },
      realAuthEnv({ ACCESS_TEAM: "<set-at-deploy>" }),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "auth_config" });
    // With the bypass (local dev, where .dev.vars does not override the placeholder): still bypasses.
    const dev = await app.request("/api/me", {}, bypassEnv({ ACCESS_TEAM: "<set-at-deploy>" }));
    expect(dev.status).toBe(200);
  });

  it("local override: blank ACCESS_TEAM/ACCESS_AUD keep the bypass even when the base vars hold the real team", async () => {
    // The test bindings (vitest.config.ts) and .dev.vars blank both, mirroring the local-dev override.
    expect(env.ACCESS_TEAM).toBe("");
    expect(env.ACCESS_AUD).toBe("");
    // Simulate wrangler.jsonc "vars" holding the real team, then the local blank override on top.
    const base = { ...env, ACCESS_TEAM: TEAM };
    const overridden = await app.request("/api/me", {}, { ...base, DEV_BYPASS_AUTH: "1", ACCESS_TEAM: env.ACCESS_TEAM, ACCESS_AUD: env.ACCESS_AUD });
    expect(overridden.status).toBe(200);
    // Without the override (real team + AUD, as deployed) the bypass is ignored.
    const deployed = await app.request("/api/me", {}, { ...base, DEV_BYPASS_AUTH: "1", ACCESS_AUD: AUD });
    expect(deployed.status).toBe(401);
    // Real team but no AUD yet: fails closed rather than bypassing.
    const noAud = await app.request("/api/me", {}, { ...base, DEV_BYPASS_AUTH: "1" });
    expect(noAud.status).toBe(500);
  });

  it("blank DEV_USER_EMAIL falls back to dev@local", async () => {
    const res = await app.request("/api/me", {}, bypassEnv({ DEV_USER_EMAIL: "  " }));
    expect(((await res.json()) as { email: string }).email).toBe("dev@local");
    expect(await countUsers("dev@local")).toBe(1);
    expect(await countUsers()).toBe(1);
  });

  it("bypass uses DEV_USER_EMAIL when set", async () => {
    const res = await app.request("/api/me", {}, bypassEnv({ DEV_USER_EMAIL: "me@example.com" }));
    expect(((await res.json()) as { email: string }).email).toBe("me@example.com");
  });

  it("two different emails create two users rows with different ids", async () => {
    const a = await app.request("/api/me", {}, bypassEnv({ DEV_USER_EMAIL: "a@example.com" }));
    const b = await app.request("/api/me", {}, bypassEnv({ DEV_USER_EMAIL: "b@example.com" }));
    const ida = ((await a.json()) as { userId: number }).userId;
    const idb = ((await b.json()) as { userId: number }).userId;
    expect(ida).not.toBe(idb);
    expect(await countUsers()).toBe(2);
  });

  it("same email in different case/whitespace maps to one row", async () => {
    const a = await app.request("/api/me", {}, bypassEnv({ DEV_USER_EMAIL: "Foo@Example.com" }));
    const b = await app.request("/api/me", {}, bypassEnv({ DEV_USER_EMAIL: "  foo@example.COM " }));
    const ra = (await a.json()) as { userId: number; email: string };
    const rb = (await b.json()) as { userId: number; email: string };
    expect(ra.userId).toBe(rb.userId);
    expect(ra.email).toBe("foo@example.com");
    expect(await countUsers()).toBe(1);
  });

  it("every registered /api route except health and login returns 401 without auth", async () => {
    const open = new Set(["/api/health", "/api/login"]);
    const routes = app.routes
      .filter((r) => r.method !== "ALL" && r.path.startsWith("/api/") && !open.has(r.path))
      .map((r) => ({ method: r.method, path: r.path.replace(/:[^/]+/g, "x") }));
    expect(routes.length).toBeGreaterThan(5); // guards against the enumeration silently going empty
    for (const { method, path } of routes) {
      // Same-origin, so the CSRF check (which runs first) lets it through to auth.
      const res = await app.request(path, { method, headers: { Origin: "http://localhost" } }, realAuthEnv());
      expect(res.status, `${method} ${path}`).toBe(401);
    }
    // unknown /api paths are guarded too, not leaked as a public 404
    expect((await app.request("/api/nope", {}, realAuthEnv())).status).toBe(401);
    expect(await countUsers()).toBe(0);
  });

  it("runs the middleware once per request (single user upsert, no duplicates)", async () => {
    await app.request("/api/me", {}, bypassEnv());
    await app.request("/api/me", {}, bypassEnv());
    expect(await countUsers()).toBe(1);
  });

  it("does not guard /api/health", async () => {
    const res = await app.request("/api/health", {}, realAuthEnv({ ACCESS_AUD: "", ACCESS_TEAM: "" }));
    expect(res.status).toBe(200);
  });

  it("GET /api/login redirects to / without auth", async () => {
    const res = await app.request("/api/login", { redirect: "manual" }, realAuthEnv());
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/");
  });
});

describe("verifyAccessJwt", () => {
  let jwks: ReturnType<typeof createLocalJWKSet>;
  let privateKey: CryptoKey;

  beforeAll(async () => {
    const pair = await generateKeyPair("RS256");
    privateKey = pair.privateKey as CryptoKey;
    const jwk = await exportJWK(pair.publicKey);
    jwks = createLocalJWKSet({ keys: [{ ...jwk, alg: "RS256", kid: "k1" }] });
  });

  const sign = (claims: Record<string, unknown>, aud = AUD, iss = ISSUER, exp: string | number = "5m") =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setAudience(aud)
      .setIssuer(iss)
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(privateKey);

  it("returns the email for a valid token", async () => {
    const token = await sign({ email: "who@example.com" });
    expect(await verifyAccessJwt(token, { jwks, aud: AUD, issuer: ISSUER })).toEqual({ email: "who@example.com" });
  });

  it("throws on wrong audience", async () => {
    const token = await sign({ email: "who@example.com" }, "other-aud");
    await expect(verifyAccessJwt(token, { jwks, aud: AUD, issuer: ISSUER })).rejects.toThrow();
  });

  it("throws on wrong issuer", async () => {
    const token = await sign({ email: "who@example.com" }, AUD, "https://evil.cloudflareaccess.com");
    await expect(verifyAccessJwt(token, { jwks, aud: AUD, issuer: ISSUER })).rejects.toThrow();
  });

  it("throws on expired token", async () => {
    const token = await sign({ email: "who@example.com" }, AUD, ISSUER, Math.floor(Date.now() / 1000) - 120);
    await expect(verifyAccessJwt(token, { jwks, aud: AUD, issuer: ISSUER })).rejects.toThrow();
  });

  it("throws when the email claim is missing", async () => {
    const token = await sign({});
    await expect(verifyAccessJwt(token, { jwks, aud: AUD, issuer: ISSUER })).rejects.toThrow();
  });
});
