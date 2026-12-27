// The MCP endpoint (/mcp): stateless Streamable HTTP, JSON responses, no sessions and no Durable Objects.
// Cloudflare Access sits in front (Managed OAuth) and forwards the usual Cf-Access-Jwt-Assertion, so the Worker
// checks it exactly as /api does. There is no OAuth code here.
import {
  createMcpHandler,
  isLegacyRequest,
  readRequestBody,
  WebStandardStreamableHTTPServerTransport,
} from "@modelcontextprotocol/server";
import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { accessAuth } from "../auth";
import type { AppEnv } from "../env";
import { buildMcpServer } from "./server";

export const MCP_MAX_BODY_BYTES = 256 * 1024;

const rpcError = (code: number, message: string) => ({ jsonrpc: "2.0", id: null, error: { code, message } });

const mcp = new Hono<AppEnv>();

// The MCP spec requires refusing a foreign Origin (DNS rebinding); native clients send none.
mcp.use("*", async (c, next) => {
  const origin = c.req.header("Origin");
  if (origin !== undefined && origin !== new URL(c.req.url).origin) return c.json({ error: "forbidden" }, 403);
  await next();
});
// csrf() reads a missing content type as a form post, which would turn a bare DELETE into 403 instead of 405.
const csrfCheck = csrf();
mcp.use("*", (c, next) => (c.req.method === "POST" ? csrfCheck(c, next) : next()));
mcp.use("*", accessAuth());

mcp.post("/", async (c) => {
  const request = c.req.raw;
  // Capped before anything parses it: a lesson is far below this.
  const body = await readRequestBody(request, MCP_MAX_BODY_BYTES);
  if (body.tooLarge) return c.json(rpcError(-32000, `Request body must not exceed ${MCP_MAX_BODY_BYTES} bytes`), 413);
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(body.text);
  } catch {
    return c.json(rpcError(-32700, "Parse error: the request body is not valid JSON"), 400);
  }

  // One server per request, bound to the caller: nothing is shared between requests or users.
  const build = () => buildMcpServer(c.env.DB, c.var.userId);
  const onerror = (err: Error) => console.warn("mcp:", err.message);

  // 2025-era clients (initialize handshake). The SDK's built-in fallback answers them with SSE, so serve them here.
  if (await isLegacyRequest(request, parsedBody)) {
    const server = build();
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    transport.onerror = onerror;
    await server.connect(transport);
    try {
      return await transport.handleRequest(request, { parsedBody });
    } finally {
      await server.close();
    }
  }

  // 2026-07-28 clients. maxSubscriptions 0: no long-lived subscriptions/listen streams, nothing here changes.
  const modern = createMcpHandler(build, { legacy: "reject", responseMode: "json", maxSubscriptions: 0, onerror });
  return modern.fetch(request, { parsedBody });
});

// No server-initiated stream and no session to end.
mcp.all("/", (c) => c.json(rpcError(-32000, "Method not allowed"), 405, { Allow: "POST" }));

mcp.onError((err, c) => {
  if (err instanceof HTTPException && err.status === 403) return c.json({ error: "forbidden" }, 403);
  console.error(err);
  return c.json({ error: "Internal error" }, 500);
});

export default mcp;
