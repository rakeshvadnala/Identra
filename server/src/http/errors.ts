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

export const notFoundError = (what: string, id: string) => new HttpError(404, "Not Found", `${what} ${id} does not exist`);

export interface Problem {
  status: number;
  title: string;
  detail?: string | undefined;
  extra?: Record<string, unknown> | undefined;
}

/** Maps any thrown error to a status and message; null means "unexpected". */
export function toProblem(err: any): Problem | null {
  if (err instanceof HttpError) return { status: err.status, title: err.message, detail: err.detail, extra: err.extra };
  if (err instanceof ZodError) {
    return {
      status: 400,
      title: "Validation failed",
      detail: err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
      extra: { errors: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
    };
  }
  if (err?.name === "PrismaClientKnownRequestError") {
    if (err.code === "P2002") return { status: 409, title: "Conflict", detail: "A record with the same unique value already exists" };
    if (err.code === "P2025") return { status: 404, title: "Not Found", detail: "The record does not exist" };
    if (err.code === "P2003") return { status: 409, title: "Conflict", detail: "A related record is missing or still in use" };
  }
  if (err?.type === "entity.parse.failed") return { status: 400, title: "Malformed JSON body" };
  if (err?.type === "entity.too.large") return { status: 413, title: "Request body too large" };
  // Other client errors from body-parser and Express (bad charset, encoding, ...).
  if (err?.status >= 400 && err.status < 500) return { status: err.status, title: err.expose ? err.message : "Bad Request" };
  return null;
}

// RFC 9457 problem details
function problem(p: Problem, instance: string) {
  return { type: "about:blank", title: p.title, status: p.status, instance, detail: p.detail, ...p.extra };
}

export const notFound: RequestHandler = (req, res) => {
  res
    .status(404)
    .type("application/problem+json")
    .json(problem({ status: 404, title: "Not Found", detail: `No route for ${req.method} ${req.path}` }, req.path));
};

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err, req, res, _next) => {
    let p = toProblem(err);
    if (!p) {
      logger.error({ err, path: req.path }, "unhandled error");
      p = { status: 500, title: "Internal Server Error" };
    }
    res.status(p.status).type("application/problem+json").json(problem(p, req.path));
  };
}
