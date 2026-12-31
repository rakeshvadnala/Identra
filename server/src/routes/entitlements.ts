import { Router } from "express";
import { z } from "zod";
import { audit } from "../audit.js";
import { attributesInput } from "../attributes.js";
import type { Db } from "../db.js";
import { notFoundError } from "../http/errors.js";
import { isUuid, parseList } from "../http/list.js";
import { invalid, validateAttributes } from "./accounts.js";

const SENSITIVITY = ["low", "medium", "high", "critical"] as const;

const create = z
  .object({
    applicationId: z.uuid(),
    type: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/, "lowercase letters, digits or -").optional(),
    value: z.string().trim().min(1).max(256),
    displayName: z.string().trim().max(200).nullish(),
    description: z.string().max(2000).nullish(),
    privileged: z.boolean().optional(),
    sensitivity: z.enum(SENSITIVITY).optional(),
    attributes: attributesInput.optional(),
  })
  .strict();
const update = create.omit({ applicationId: true }).partial();

const LIST = {
  filters: { applicationId: "uuid", type: "string", privileged: "boolean", sensitivity: SENSITIVITY, value: "string" },
  sort: ["value", "displayName", "type", "sensitivity", "createdAt", "updatedAt"],
  search: ["value", "displayName", "description"],
} as const;

const include = {
  application: { select: { id: true, key: true, name: true } },
  _count: { select: { members: true } },
};

/**
 * Entitlements of every type; with `fixedType` ("group") it serves /groups,
 * which only sees and creates entitlements of that type.
 */
export function entitlementsRouter(db: Db, fixedType?: string) {
  const r = Router();
  const label = fixedType === "group" ? "Group" : "Entitlement";
  r.param("id", (_req, _res, next, id) => next(isUuid(id) ? undefined : notFoundError(label, id)));

  async function load(id: string) {
    const ent = await db.entitlement.findUnique({ where: { id }, include: { application: true } });
    if (!ent || (fixedType && ent.type !== fixedType)) throw notFoundError(label, id);
    return ent;
  }

  r.get("/", async (req, res) => {
    const { where, orderBy, skip, take, limit, offset } = parseList(req.query, LIST);
    if (fixedType) where.type = fixedType;
    const [items, total] = await Promise.all([
      db.entitlement.findMany({ where, orderBy, skip, take, include }),
      db.entitlement.count({ where }),
    ]);
    res.json({ items, total, limit, offset });
  });

  r.post("/", async (req, res) => {
    const data = create.parse(req.body);
    if (fixedType) data.type = fixedType;
    const app = await db.application.findUnique({ where: { id: data.applicationId } });
    if (!app) invalid(`application ${data.applicationId} does not exist`);
    validateAttributes(app.entitlementSchema, data.attributes ?? {});
    const ent = await db.entitlement.create({ data, include });
    await audit(db, req, { action: "create", targetType: "entitlement", targetId: ent.id, after: ent });
    res.status(201).location(`${req.baseUrl}/${ent.id}`).json(ent);
  });

  r.get("/:id", async (req, res) => {
    await load(req.params.id);
    res.json(await db.entitlement.findUnique({ where: { id: req.params.id }, include }));
  });

  r.patch("/:id", async (req, res) => {
    const data = update.parse(req.body);
    if (fixedType) delete data.type;
    const before = await load(req.params.id);
    if (data.attributes) validateAttributes(before.application.entitlementSchema, data.attributes);
    const ent = await db.entitlement.update({ where: { id: before.id }, data, include });
    const { application: _a, ...beforePlain } = before;
    await audit(db, req, { action: "update", targetType: "entitlement", targetId: ent.id, before: beforePlain, after: ent });
    res.json(ent);
  });

  r.delete("/:id", async (req, res) => {
    const { application: _a, ...before } = await load(req.params.id);
    await db.entitlement.delete({ where: { id: before.id } });
    await audit(db, req, { action: "delete", targetType: "entitlement", targetId: before.id, before, message: "memberships removed with it" });
    res.status(204).end();
  });

  return r;
}

export { create as entitlementsCreate, update as entitlementsUpdate };
export { LIST as entitlementsList };
