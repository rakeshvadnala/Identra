import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the API runs on :3000 (npm run dev at the root); Vite proxies to it.
// 127.0.0.1, not localhost: without authentication the API only listens on 127.0.0.1.
const api = "http://127.0.0.1:3000";
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": api, "/scim": api, "/oauth": api, "/health": api } },
});
