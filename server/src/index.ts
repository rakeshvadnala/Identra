import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db.js";
import { createLogger } from "./logger.js";

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error((err as Error).message);
  process.exit(1);
}

const logger = createLogger(config.LOG_LEVEL);
const db = createDb(config.DATABASE_URL);
const app = createApp({ config, db, logger });

// Without authentication the server only accepts connections from this machine.
const host = config.HOST ?? (config.AUTH_METHODS.includes("none") ? "127.0.0.1" : "0.0.0.0");
const server = app.listen(config.PORT, host, () => {
  logger.info({ host, port: config.PORT, env: config.NODE_ENV, authMethods: config.AUTH_METHODS }, `Identra listening on http://${host}:${config.PORT}`);
});

function shutdown(signal: string) {
  logger.info({ signal }, "shutting down");
  server.close(async () => {
    await db.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
