/**
 * Typed fetch wrapper for the Worker API. Pure module (no DOM, no React): the node test project imports it.
 *
 * Cloudflare Access sits in front of everything. When the Access session expires, a same-origin fetch is
 * answered by the edge (redirect to <team>.cloudflareaccess.com or a login HTML page), never by our API.
 * With `redirect: "manual"` that redirect surfaces as an `opaqueredirect` response. Any such answer is
 * classified as "auth" → `AuthExpiredError` → the global ReloginBanner sends the user to /api/login, a
 * top-level navigation that Access can intercept and re-auth.
 */

export type ResponseClass = "ok" | "auth" | "error";

export interface ResponseInfo {
  type: string;
  redirected: boolean;
  status: number;
  url: string;
  contentType: string | null;
}

export function classifyResponse(r: ResponseInfo): ResponseClass {
  if (r.type === "opaqueredirect") return "auth";
  if (r.status === 401) return "auth";
  if (r.redirected && isAccessHost(r.url)) return "auth";
  const ok = r.status >= 200 && r.status < 300;
  // Our API only speaks JSON; an HTML page is the Access login page served in place of it.
  if (ok && r.contentType?.toLowerCase().includes("text/html")) return "auth";
  return ok ? "ok" : "error";
}

function isAccessHost(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === "cloudflareaccess.com" || host.endsWith(".cloudflareaccess.com");
  } catch {
    return false;
  }
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export class AuthExpiredError extends ApiError {
  constructor() {
    super(401, "auth");
    this.name = "AuthExpiredError";
  }
}

type Listener = () => void;
const authListeners = new Set<Listener>();

/** Subscribe to "session expired" events (fired before `AuthExpiredError` is thrown). Returns unsubscribe. */
export function onAuthExpired(listener: Listener): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

export interface ApiInit extends Omit<RequestInit, "body"> {
  body?: RequestInit["body"];
  /** Serialised as the JSON request body (sets content-type). */
  json?: unknown;
}

export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  const { json, ...rest } = init;
  const headers = new Headers(rest.headers);
  headers.set("accept", "application/json");
  let body = rest.body;
  if (json !== undefined) {
    headers.set("content-type", "application/json");
    body = JSON.stringify(json);
  }

  let res: Response;
  try {
    res = await fetch(path, { ...rest, headers, body, redirect: "manual", credentials: "same-origin" });
  } catch {
    throw new ApiError(0, NETWORK_ERROR);
  }

  const kind = classifyResponse({
    type: res.type,
    redirected: res.redirected,
    status: res.status,
    url: res.url,
    contentType: res.headers.get("content-type"),
  });

  if (kind === "auth") {
    for (const l of authListeners) l();
    throw new AuthExpiredError();
  }
  if (kind === "error") throw new ApiError(res.status, await errorMessage(res));
  if (res.status === 204) return undefined as T;
  let text: string;
  try {
    text = await res.text();
  } catch {
    throw new ApiError(0, NETWORK_ERROR);
  }
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new ApiError(res.status, INVALID_RESPONSE);
  }
}

/** A 2xx whose body is not JSON (proxy/edge page, truncated body). */
export const INVALID_RESPONSE = "The server sent an invalid response";
export const NETWORK_ERROR = "Can't reach the server. Check your connection and try again";

async function errorMessage(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    if (typeof data.error === "string" && data.error) return data.error;
  } catch {
    // fall through
  }
  return `Server error (${res.status})`;
}
