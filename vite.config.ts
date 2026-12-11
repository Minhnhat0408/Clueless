import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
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
        globPatterns: ["**/*.{js,css,html,svg,png,webmanifest}"],
        // Lesson images can grow without bound (network on demand); the manifest is added by the plugin itself.
        globIgnores: ["content-assets/**", "manifest.webmanifest"],
      },
      // Icons are already matched by globPatterns; avoid duplicate precache entries.
      includeManifestIcons: false,
      manifest: {
        name: "Clueless",
        short_name: "Clueless",
        description: "Học mỗi ngày: ôn thẻ, test, bài mới.",
        lang: "vi",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#f6f5f1",
        theme_color: "#2b6e55",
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
