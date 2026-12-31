import { readFileSync } from "node:fs";
import express from "express";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import type { Logger } from "pino";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { errorHandler, notFound } from "./http/errors.js";
import { redactUrl } from "./logger.js";

// Resolves to server/package.json from both src/ and dist/.
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

export interface AppDeps {
  config: Config;
  db: Pick<Db, "$queryRaw">;
  logger: Logger;
}

export function createApp({ db, logger }: AppDeps) {
  const app = express();

  app.use(helmet());
  app.use(
    pinoHttp({
      logger,
      serializers: {
        // Method, path and status only: bodies and headers can carry credentials.
        req: (req) => ({ id: req.id, method: req.method, url: redactUrl(req.url) }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(express.json({ limit: "1mb", type: ["application/json", "application/scim+json"] }));

  app.get("/health", async (_req, res) => {
    let database: "up" | "down" = "up";
    try {
      await db.$queryRaw`SELECT 1`;
    } catch (err) {
      logger.warn({ err }, "health check: database unreachable");
      database = "down";
    }
    res.status(database === "up" ? 200 : 503).json({
      name: "Identra",
      version,
      status: database === "up" ? "ok" : "degraded",
      database,
    });
  });

  app.use(notFound);
  app.use(errorHandler(logger));
  return app;
}
