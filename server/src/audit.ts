import type { Request } from "express";
import type { Db, Tx } from "./db.js";

export interface AuditEntry {
  action: string;
  targetType: string;
  targetId?: string | null;
  before?: unknown;
  after?: unknown;
  message?: string;
}

/** Dates and other values made plain JSON for Json columns. */
export const plain = (v: unknown) => (v === undefined || v === null ? undefined : JSON.parse(JSON.stringify(v)));

// shortcut: written after the change, outside its transaction, so a failed audit write leaves the change unlogged; move into the transaction if that matters.
export function audit(db: Db | Tx, req: Request, e: AuditEntry) {
  return db.auditLog.create({
    data: {
      actor: req.res?.locals.actor ?? "anonymous",
      source: req.baseUrl.startsWith("/scim") ? "scim" : req.res?.locals.via === "session" ? "ui" : "rest",
      action: e.action,
      targetType: e.targetType,
      targetId: e.targetId ?? null,
      before: plain(e.before),
      after: plain(e.after),
      success: true,
      message: e.message ?? null,
      requestId: req.id === undefined ? null : String(req.id),
    },
  });
}
