import { Router } from "express";
import { z } from "zod";
import { audit } from "../audit.js";
import { attributeDefs } from "../attributes.js";
import type { Db } from "../db.js";
import { notFoundError } from "../http/errors.js";
import { isUuid, parseList } from "../http/list.js";

const TYPES = ["source", "target", "both"] as const;
const MODES = ["internal", "external"] as const;
const LEAVER = ["disable", "delete"] as const;

const create = z
  .object({
    key: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/, "2-63 lowercase letters, digits or -"),
    name: z.string().trim().min(1).max(200),
    description: z.string().max(2000).nullish(),
    type: z.enum(TYPES).optional(),
    provisioningMode: z.enum(MODES).optional(),
    leaverAction: z.enum(LEAVER).optional(),
    accountSchema: attributeDefs.optional(),
    entitlementSchema: attributeDefs.optional(),
    enabled: z.boolean().optional(),
  })
  .strict();
const update = create.partial();
const schemaBody = z.object({ accountSchema: attributeDefs, entitlementSchema: attributeDefs }).partial().strict();

const LIST = {
  filters: { type: TYPES, provisioningMode: MODES, enabled: "boolean", key: "string" },
  sort: ["key", "name", "type", "createdAt", "updatedAt"],
  search: ["key", "name", "description"],
} as const;

const counts = { _count: { select: { accounts: true, entitlements: true, birthrightRules: true } } };

/** Applications are addressed by UUID or by key. */
export const appWhere = (idOrKey: string) => (isUuid(idOrKey) ? { id: idOrKey } : { key: idOrKey });

export function applicationsRouter(db: Db) {
  const r = Router();

  async function load(idOrKey: string) {
    const app = await db.application.findUnique({ where: appWhere(idOrKey) });
    if (!app) throw notFoundError("Application", idOrKey);
    return app;
  }

  r.get("/", async (req, res) => {
    const { where, orderBy, skip, take, limit, offset } = parseList(req.query, LIST);
    const [items, total] = await Promise.all([
      db.application.findMany({ where, orderBy, skip, take, include: counts }),
      db.application.count({ where }),
    ]);
    res.json({ items, total, limit, offset });
  });

  r.post("/", async (req, res) => {
    const app = await db.application.create({ data: create.parse(req.body) });
    await audit(db, req, { action: "create", targetType: "application", targetId: app.id, after: app });
    res.status(201).location(`${req.baseUrl}/${app.id}`).json(app);
  });

  r.get("/:id", async (req, res) => {
    const app = await db.application.findUnique({ where: appWhere(req.params.id), include: counts });
    if (!app) throw notFoundError("Application", req.params.id);
    res.json(app);
  });

  r.patch("/:id", async (req, res) => {
    const data = update.parse(req.body);
    const before = await load(req.params.id);
    const app = await db.application.update({ where: { id: before.id }, data });
    await audit(db, req, { action: "update", targetType: "application", targetId: app.id, before, after: app });
    res.json(app);
  });

  r.delete("/:id", async (req, res) => {
    const before = await load(req.params.id);
    await db.application.delete({ where: { id: before.id } });
    await audit(db, req, { action: "delete", targetType: "application", targetId: before.id, before, message: "accounts and entitlements deleted with it" });
    res.status(204).end();
  });

  r.get("/:id/schema", async (req, res) => {
    const { accountSchema, entitlementSchema } = await load(req.params.id);
    res.json({ accountSchema, entitlementSchema });
  });

  r.put("/:id/schema", async (req, res) => {
    const data = schemaBody.parse(req.body);
    const before = await load(req.params.id);
    const app = await db.application.update({ where: { id: before.id }, data });
    await audit(db, req, {
      action: "update-schema",
      targetType: "application",
      targetId: app.id,
      before: { accountSchema: before.accountSchema, entitlementSchema: before.entitlementSchema },
      after: data,
    });
    res.json({ accountSchema: app.accountSchema, entitlementSchema: app.entitlementSchema });
  });

  return r;
}

export { create as applicationsCreate, update as applicationsUpdate };
export { LIST as applicationsList };
