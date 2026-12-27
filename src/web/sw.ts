/// <reference lib="webworker" />
/**
 * Service worker (vite-plugin-pwa injectManifest; built only by `vite build`).
 *
 * Rules (global constraint): nothing under /api/* is ever cached or answered from the SW. Only the build's
 * static assets are precached, and the SPA navigation fallback explicitly skips /api so /api/login reaches
 * Cloudflare Access + the Worker over the network.
 */
import { clientsClaim } from "workbox-core";
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";

declare let self: ServiceWorkerGlobalScope;

// registerType "autoUpdate": a new SW takes over immediately; the page reloads via virtual:pwa-register.
self.skipWaiting();
clientsClaim();

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// SPA deep links (/topic/x, /review …) work offline. /api/* and /mcp navigations always go to the network, and so does
// /cdn-cgi/* — Cloudflare Access's login callback (/cdn-cgi/access/authorized) sets the CF_Authorization cookie
// at the edge; answering it with index.html would break re-login.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api(?:\/|$)/, /^\/mcp(?:\/|$)/, /^\/cdn-cgi\//],
  }),
);

// Japanese font (Zen Maru Gothic): ~120 unicode-range files per weight are too many to precache, so the ones the
// browser actually requests are kept cache-first (file names are content-hashed, so a cached copy never goes
// stale). Offline before first use, Japanese text falls back to the system font.
const JA_FONT_CACHE = "clueless-fonts-ja";
registerRoute(
  ({ url, request }) =>
    url.origin === self.location.origin &&
    request.destination === "font" &&
    url.pathname.startsWith("/assets/zen-maru-gothic-"),
  async ({ request }) => {
    const cache = await caches.open(JA_FONT_CACHE);
    const hit = await cache.match(request);
    if (hit) return hit;
    const res = await fetch(request);
    if (res.ok) await cache.put(request, res.clone());
    return res;
  },
);

// ---------------------------------------------------------------------------------------------------------
// Web Push (FR11). Payload = JSON { kind, title, body, url } from src/worker/services/push.ts.
// Every push MUST show a notification (Safari revokes subscriptions that receive silent pushes), so a
// malformed payload still produces a generic one.
// ---------------------------------------------------------------------------------------------------------

interface PushData {
  kind?: string;
  title?: string;
  body?: string;
  url?: string;
}

function readPush(event: PushEvent): PushData {
  try {
    const data: unknown = event.data?.json();
    return data && typeof data === "object" ? (data as PushData) : {};
  } catch {
    return {};
  }
}

/** Same-origin path to open; anything else falls back to "/". */
function safeUrl(url: unknown): string {
  if (typeof url !== "string") return "/";
  try {
    const u = new URL(url, self.location.origin);
    return u.origin === self.location.origin ? u.pathname + u.search + u.hash : "/";
  } catch {
    return "/";
  }
}

self.addEventListener("push", (event) => {
  const data = readPush(event);
  const title = typeof data.title === "string" && data.title ? data.title : "Clueless";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof data.body === "string" ? data.body : "Time to study.",
      data: { url: safeUrl(data.url) },
      icon: "/icons/icon-192.png",
      tag: typeof data.kind === "string" ? data.kind : "reminder",
      // Same tag replaces an undismissed one (e.g. yesterday's); still alert the user.
      ...({ renotify: true } as NotificationOptions),
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = safeUrl((event.notification.data as { url?: unknown } | null)?.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if (new URL(client.url).origin !== self.location.origin) continue;
        try {
          const focused = await client.focus();
          await focused.navigate(url);
          return;
        } catch {
          // Not focusable/navigable (e.g. uncontrolled): open a fresh window below.
        }
      }
      await self.clients.openWindow(url);
    })(),
  );
});
