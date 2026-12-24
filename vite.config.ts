import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": new URL("./src", import.meta.url).pathname.replace(/^\/(\w:)/, "$1") } },
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/backup/**"] } },
  // WebView2 updates itself; the oldest is Safari on macOS 13.
  build: { target: ["chrome120", "safari16"] },
  test: { environment: "jsdom", include: ["{src,worker}/**/*.test.{ts,tsx}"] },
});
