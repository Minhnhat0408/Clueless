import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, AuthExpiredError, classifyResponse, INVALID_RESPONSE, onAuthExpired } from "../../src/web/api";

const base = { type: "basic", redirected: false, status: 200, url: "https://clueless.example/api/today", contentType: "application/json" };

describe("classifyResponse", () => {
  it("treats an opaque redirect (Access bounce with redirect: manual) as auth", () => {
    expect(classifyResponse({ ...base, type: "opaqueredirect", status: 0, contentType: null })).toBe("auth");
  });

  it("treats a followed redirect to *.cloudflareaccess.com as auth", () => {
    expect(
      classifyResponse({ ...base, redirected: true, url: "https://team.cloudflareaccess.com/cdn-cgi/access/login", contentType: "text/html" }),
    ).toBe("auth");
  });

  it("treats 401 as auth", () => {
    expect(classifyResponse({ ...base, status: 401 })).toBe("auth");
  });

  it("treats a 200 HTML page (Access login page served in place) as auth", () => {
    expect(classifyResponse({ ...base, contentType: "text/html; charset=utf-8" })).toBe("auth");
  });

  it("treats 200 JSON as ok", () => {
    expect(classifyResponse({ ...base, contentType: "application/json; charset=UTF-8" })).toBe("ok");
  });

  it("treats 500 JSON as error", () => {
    expect(classifyResponse({ ...base, status: 500 })).toBe("error");
  });

  it("does not treat a same-origin redirect as auth", () => {
    expect(classifyResponse({ ...base, redirected: true, url: "https://clueless.example/api/today" })).toBe("ok");
  });
});

describe("api()", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function json(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }

  it("calls fetch with redirect: manual and same-origin credentials, and parses JSON", async () => {
    const fetchMock = vi.fn(async () => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    await expect(api<{ ok: boolean }>("/api/today")).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(path).toBe("/api/today");
    expect(init.redirect).toBe("manual");
    expect(init.credentials).toBe("same-origin");
  });

  it("sends a JSON body with a content-type header", async () => {
    const fetchMock = vi.fn(async () => json({ ok: true }));
    vi.stubGlobal("fetch", fetchMock);
    await api("/api/settings", { method: "PUT", json: { testSize: 5 } });
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.method).toBe("PUT");
    expect(init.body).toBe(JSON.stringify({ testSize: 5 }));
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(init.redirect).toBe("manual");
  });

  it("throws AuthExpiredError and notifies listeners on an opaque redirect", async () => {
    const opaque = { type: "opaqueredirect", redirected: false, status: 0, url: "", headers: new Headers(), ok: false };
    vi.stubGlobal("fetch", vi.fn(async () => opaque as unknown as Response));
    const listener = vi.fn();
    const off = onAuthExpired(listener);
    await expect(api("/api/today")).rejects.toBeInstanceOf(AuthExpiredError);
    expect(listener).toHaveBeenCalledTimes(1);
    off();
  });

  it("throws AuthExpiredError on 401", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "auth" }, 401)));
    await expect(api("/api/today")).rejects.toBeInstanceOf(AuthExpiredError);
  });

  it("throws ApiError carrying the server message on 500", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: "boom" }, 500)));
    const err = await api("/api/today").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).not.toBeInstanceOf(AuthExpiredError);
    expect((err as ApiError).status).toBe(500);
    expect((err as ApiError).message).toBe("boom");
  });

  it("returns undefined for 204", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
    await expect(api("/api/today/busy", { method: "POST" })).resolves.toBeUndefined();
  });

  it("throws ApiError(0) when fetch rejects (offline), without firing the auth listener", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }));
    const listener = vi.fn();
    const off = onAuthExpired(listener);
    const err = await api("/api/today").catch((e: unknown) => e);
    off();
    expect(err).toBeInstanceOf(ApiError);
    expect(err).not.toBeInstanceOf(AuthExpiredError);
    expect((err as ApiError).status).toBe(0);
    expect(listener).not.toHaveBeenCalled();
  });

  it("throws a Vietnamese ApiError (not a SyntaxError) for a 200 with a non-JSON body", async () => {
    for (const type of ["application/json", "text/plain"]) {
      vi.stubGlobal("fetch", vi.fn(async () => new Response("oops <not json>", { status: 200, headers: { "content-type": type } })));
      const err = await api("/api/today").catch((e: unknown) => e);
      expect(err).toBeInstanceOf(ApiError);
      expect(err).not.toBeInstanceOf(AuthExpiredError);
      expect((err as ApiError).status).toBe(200);
      expect((err as ApiError).message).toBe(INVALID_RESPONSE);
    }
  });
});
