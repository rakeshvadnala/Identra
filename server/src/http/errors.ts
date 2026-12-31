import type { ErrorRequestHandler, RequestHandler } from "express";
import type { Logger } from "pino";
import { ZodError } from "zod";

/** An error that maps directly to an HTTP response. */
export class HttpError extends Error {
  readonly status: number;
  readonly detail: string | undefined;
  readonly extra: Record<string, unknown> | undefined;

  constructor(status: number, title: string, detail?: string, extra?: Record<string, unknown>) {
    super(title);
    this.status = status;
    this.detail = detail;
    this.extra = extra;
  }
}

// RFC 9457 problem details
function problem(status: number, title: string, instance: string, more: Record<string, unknown> = {}) {
  return { type: "about:blank", title, status, instance, ...more };
}

export const notFound: RequestHandler = (req, res) => {
  res
    .status(404)
    .type("application/problem+json")
    .json(problem(404, "Not Found", req.path, { detail: `No route for ${req.method} ${req.path}` }));
};

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, _next) => {
    let body;
    if (err instanceof HttpError) {
      body = problem(err.status, err.message, req.path, { detail: err.detail, ...err.extra });
    } else if (err instanceof ZodError) {
      body = problem(400, "Validation failed", req.path, {
        errors: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
      });
    } else if (err?.type === "entity.parse.failed") {
      body = problem(400, "Malformed JSON body", req.path);
    } else if (err?.type === "entity.too.large") {
      body = problem(413, "Request body too large", req.path);
    } else if (err?.status >= 400 && err.status < 500) {
      // Other client errors from body-parser and Express (bad charset, encoding, ...).
      body = problem(err.status, err.expose ? err.message : "Bad Request", req.path);
    } else {
      logger.error({ err, path: req.path }, "unhandled error");
      body = problem(500, "Internal Server Error", req.path);
    }
    res.status(body.status).type("application/problem+json").json(body);
  };
}
