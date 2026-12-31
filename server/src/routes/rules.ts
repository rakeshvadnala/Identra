import { Router } from "express";
import { z } from "zod";
import { audit } from "../audit.js";
import type { Db } from "../db.js";
import { notFoundError } from "../http/errors.js";
import { isUuid, parseList } from "../http/list.js";
import { CRITERIA_FIELDS } from "../lifecycle.js";
import { assertEntitlementsInApp, invalid } from "./accounts.js";

const criteria = z.partialRecord(z.enum(CRITERIA_FIELDS), z.string().min(1).max(100));
const create = z
  .object({
    applicationId: z.uuid(),
    name: z.string().trim().min(1).max(200),
    criteria: criteria.optional(),
    entitlementIds: z.array(z.uuid()).min(1).max(100),
    enabled: z.boolean().optional(),
  })
  .strict();
const update = create.omit({ applicationId: true }).partial();

const LIST = { filters: { applicationId: "uuid", enabled: "boolean" }, sort: ["name", "createdAt"], search: ["name"] } as const;
const include = { entitlements: { select: { id: true, type: true, value: true, displayName: true, privileged: true } }, application: { select: { id: true, key: true, name: true } } };

/** Birthright rules: identities whose attributes match `criteria` get `entitlements` in the rule's application. */
export function rulesRouter(db: Db) {
  const r = Router();
  r.param("id", (_req, _res, next, id) => next(isUuid(id) ? undefined : notFoundError("Birthright rule", id)));

  r.get("/", async (req, res) => {
    const { where, orderBy, skip, take, limit, offset } = parseList(req.query, LIST);
    const [items, total] = await Promise.all([db.birthrightRule.findMany({ where, orderBy, skip, take, include }), db.birthrightRule.count({ where })]);
    res.json({ items, total, limit, offset });
  });

  r.post("/", async (req, res) => {
    const { entitlementIds, ...data } = create.parse(req.body);
    if (!(await db.application.findUnique({ where: { id: data.applicationId } }))) invalid(`application ${data.applicationId} does not exist`);
    await assertEntitlementsInApp(db, data.applicationId, entitlementIds);
    const rule = await db.birthrightRule.create({ data: { ...data, entitlements: { connect: entitlementIds.map((id) => ({ id })) } }, include });
    await audit(db, req, { action: "create", targetType: "birthright-rule", targetId: rule.id, after: rule });
    res.status(201).location(`${req.baseUrl}/${rule.id}`).json(rule);
  });

  r.get("/:id", async (req, res) => {
    const rule = await db.birthrightRule.findUnique({ where: { id: req.params.id }, include });
    if (!rule) throw notFoundError("Birthright rule", req.params.id);
    res.json(rule);
  });

  r.patch("/:id", async (req, res) => {
    const { entitlementIds, ...data } = update.parse(req.body);
    const before = await db.birthrightRule.findUnique({ where: { id: req.params.id }, include });
    if (!before) throw notFoundError("Birthright rule", req.params.id);
    if (entitlementIds) await assertEntitlementsInApp(db, before.applicationId, entitlementIds);
    const rule = await db.birthrightRule.update({
      where: { id: before.id },
      data: { ...data, ...(entitlementIds && { entitlements: { set: entitlementIds.map((id) => ({ id })) } }) },
      include,
    });
    await audit(db, req, { action: "update", targetType: "birthright-rule", targetId: rule.id, before, after: rule });
    res.json(rule);
  });

  r.delete("/:id", async (req, res) => {
    const before = await db.birthrightRule.delete({ where: { id: req.params.id } });
    await audit(db, req, { action: "delete", targetType: "birthright-rule", targetId: before.id, before });
    res.status(204).end();
  });

  return r;
}

export { create as rulesCreate, update as rulesUpdate };
export { LIST as rulesList };
