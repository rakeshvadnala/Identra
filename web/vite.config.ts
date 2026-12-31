import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// In development the API runs on :3000 (npm run dev at the root); Vite proxies to it.
const api = "http://localhost:3000";
export default defineConfig({
  plugins: [react()],
  server: { port: 5173, proxy: { "/api": api, "/scim": api, "/health": api } },
});
