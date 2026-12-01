import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The app version: from the release tag in CI (VITE_APP_VERSION), else tauri.conf.json.
const desktopConfig = JSON.parse(readFileSync(new URL("../desktop/src-tauri/tauri.conf.json", import.meta.url), "utf8")) as { version: string };
const version = process.env.VITE_APP_VERSION || desktopConfig.version;

export default defineConfig({
  plugins: [react()],
  // Relative asset paths so the same build works on a server and inside Tauri.
  base: "./",
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: {
    port: Number(process.env.PORT) || 5173,
    strictPort: true,
    // During development the share API runs separately (npm run dev -w @pointking/server).
    proxy: { "/api": process.env.PK_SERVER || "http://localhost:8787" },
  },
  build: { target: "es2022" },
});
