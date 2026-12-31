import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

// Picks up TEST_DATABASE_URL from the root .env; variables already set win.
if (existsSync("../.env")) process.loadEnvFile("../.env");

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    globalSetup: ["test/global-setup.ts"],
  },
});
