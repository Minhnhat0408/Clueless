import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { VitePWA } from "vite-plugin-pwa";

/**
 * Lazily imported vendor code (mermaid and its diagram/layout chunks, several MB) goes to assets/lazy/ so the
 * service worker does not precache it: it is fetched on demand when a lesson with a diagram is opened.
 * workbox-window stays precached (the app loads it on every start).
 * App chunks built from src/web/lazy/ (the library graph with d3-force / d3-zoom) go there too: they import
 * vendor chunks from assets/lazy/, and a precached file must never import those statically.
 */
function chunkFileNames(chunk: { moduleIds: string[] }): string {
  const ids = chunk.moduleIds.filter((id) => !id.startsWith("\0"));
  const lazyVendor =
    ids.length > 0 && ids.every((id) => id.includes("/node_modules/")) && !ids.some((id) => id.includes("/workbox-"));
  const lazyApp = ids.some((id) => id.includes("/src/web/lazy/"));
  return lazyVendor || lazyApp ? "assets/lazy/[name]-[hash].js" : "assets/[name]-[hash].js";
}

export default defineConfig({
  environments: {
    client: {
      build: {
        rolldownOptions: { output: { chunkFileNames } },
        // Fonts stay separate files (never base64 in the CSS): unicode-range then loads only what a page uses.
        assetsInlineLimit: (file: string) => (/\.woff2?$/.test(file) ? false : undefined),
      },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    cloudflare(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src/web",
      filename: "sw.ts",
      registerType: "autoUpdate",
      // Registered from main.tsx via virtual:pwa-register.
      injectRegister: false,
      // Behind Cloudflare Access the manifest must be fetched with the session cookie.
      useCredentials: true,
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,svg,png,webmanifest,woff2}"],
        // Lesson images can grow without bound and lazy vendor chunks are large (both network on demand); the
        // manifest is added by the plugin itself. Zen Maru Gothic (Japanese) is ~120 unicode-range files per
        // weight: the service worker caches the ones actually used at runtime instead (sw.ts).
        globIgnores: ["content-assets/**", "manifest.webmanifest", "assets/lazy/**", "assets/zen-maru-gothic-*"],
      },
      // Icons are already matched by globPatterns; avoid duplicate precache entries.
      includeManifestIcons: false,
      manifest: {
        name: "Clueless",
        short_name: "Clueless",
        description: "Daily study: card reviews, a short test, new lessons.",
        lang: "en",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#0a0e28",
        theme_color: "#0a0e28",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      devOptions: { enabled: false },
    }),
  ],
});
