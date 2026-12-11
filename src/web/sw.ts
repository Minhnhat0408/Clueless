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

// SPA deep links (/topic/x, /review …) work offline. /api/* navigations always go to the network, and so does
// /cdn-cgi/* — Cloudflare Access's login callback (/cdn-cgi/access/authorized) sets the CF_Authorization cookie
// at the edge; answering it with index.html would break re-login.
registerRoute(
  new NavigationRoute(createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api(?:\/|$)/, /^\/cdn-cgi\//],
  }),
);

// ---------------------------------------------------------------------------------------------------------
// Task 13: Web Push handlers go here (self.addEventListener("push", …) / ("notificationclick", …)).
// ---------------------------------------------------------------------------------------------------------
