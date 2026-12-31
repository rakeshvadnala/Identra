import request from "supertest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createDb } from "../src/db.js";
import { createLogger } from "../src/logger.js";

export const TEST_DB = process.env.TEST_DATABASE_URL;

/** A real app on the test database. Call seed() in beforeAll to reset the data. */
export function testApp(env: Record<string, string> = {}) {
  const config = loadConfig({ DATABASE_URL: TEST_DB ?? "postgresql://unset/x", NODE_ENV: "test", ...env });
  const db = createDb(config.DATABASE_URL);
  const app = createApp({ config, db, logger: createLogger("silent") });
  return { db, app, http: () => request(app) };
}
