import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  // Relative asset paths so the same build works on a server and inside Tauri.
  base: "./",
  server: {
    port: Number(process.env.PORT) || 5173,
    strictPort: true,
    // During development the share API runs separately (npm run dev -w @pointking/server).
    proxy: { "/api": process.env.PK_SERVER || "http://localhost:8787" },
  },
  build: { target: "es2022" },
});
