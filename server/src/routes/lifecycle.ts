import { Router } from "express";
import type { Db } from "../db.js";
import { notFoundError } from "../http/errors.js";
import { isUuid, parseList } from "../http/list.js";
import { LIFECYCLE_TYPES, type LifecycleType, eventInclude, runLifecycle } from "../lifecycle.js";

export const EVENTS = {
  filters: { type: LIFECYCLE_TYPES, status: ["success", "partial", "failed"], identityId: "uuid", dryRun: "boolean" },
  sort: ["createdAt", "type", "status"],
  search: ["actor", "error"],
} as const;

export function lifecycleRouter(db: Db) {
  const r = Router();

  r.get("/events", async (req, res) => {
    const { where, orderBy, skip, take, limit, offset } = parseList({ sort: "-createdAt", ...req.query }, EVENTS);
    const [items, total] = await Promise.all([
      db.lifecycleEvent.findMany({ where, orderBy, skip, take, include: { identity: eventInclude.identity, _count: { select: { steps: true } } } }),
      db.lifecycleEvent.count({ where }),
    ]);
    res.json({ items, total, limit, offset });
  });

  r.get("/events/:id", async (req, res) => {
    const event = isUuid(req.params.id) ? await db.lifecycleEvent.findUnique({ where: { id: req.params.id }, include: eventInclude }) : null;
    if (!event) throw notFoundError("Lifecycle event", req.params.id);
    res.json(event);
  });

  // POST /lifecycle/joiner|mover|leaver|rehire[?dryRun=true]
  for (const type of LIFECYCLE_TYPES) {
    r.post(`/${type}`, async (req, res) => {
      const dryRun = req.query.dryRun === "true";
      const event = await runLifecycle(db, type as LifecycleType, req.body, { dryRun, actor: res.locals.actor ?? "anonymous" });
      res.status(event.status === "failed" ? 422 : dryRun ? 200 : 201).json(event);
    });
  }

  return r;
}
