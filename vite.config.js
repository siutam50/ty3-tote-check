import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const base = process.env.GITHUB_PAGES === "1" ? "/ty3-tote-check/" : "/";

export default defineConfig({
  base,
  server: {
    host: "0.0.0.0",
    port: 3847,
    strictPort: true,
  },
  preview: {
    host: "0.0.0.0",
    port: 3847,
    strictPort: true,
  },
  plugins: [
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false,
      includeAssets: ["ocr/**/*", "icons/**/*", "TY3_Tote_Check_使用教學.pptx"],
      manifest: {
        name: "TY3 Tote Check",
        short_name: "TY3 Check",
        description: "TY3 tote checking · offline OCR · PPT export",
        theme_color: "#0f1419",
        background_color: "#0f1419",
        display: "standalone",
        orientation: "portrait",
        start_url: "./",
        scope: "./",
        lang: "zh-Hant",
        icons: [
          {
            src: "icons/icon-192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "icons/icon-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any maskable",
          },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,ico,png,svg,woff2,wasm,gz,pptx,webmanifest}"],
        maximumFileSizeToCacheInBytes: 25 * 1024 * 1024,
        navigateFallback: "index.html",
        navigateFallbackDenylist: [/^\/__cursor/],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
});
