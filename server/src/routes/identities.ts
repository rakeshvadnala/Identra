import { Router } from "express";
import { z } from "zod";
import { audit } from "../audit.js";
import { attributesInput } from "../attributes.js";
import type { Db } from "../db.js";
import { HttpError, notFoundError } from "../http/errors.js";
import { isUuid, parseList } from "../http/list.js";

const STATUSES = ["active", "inactive", "terminated"] as const;
const text = (max = 100) => z.string().trim().min(1).max(max);

const fields = {
  employeeId: text(64),
  firstName: text(),
  lastName: text(),
  displayName: text(200).nullish(),
  email: z.email(),
  department: text().nullish(),
  title: text().nullish(),
  location: text().nullish(),
  managerId: z.uuid().nullish(),
  status: z.enum(STATUSES).optional(),
  hireDate: z.coerce.date().nullish(),
  terminationDate: z.coerce.date().nullish(),
  attributes: attributesInput.optional(),
};
export const identityCreate = z.object(fields).strict();
export const identityUpdate = identityCreate.partial();
const bulkItem = identityUpdate.extend({ employeeId: fields.employeeId });
const bulkBody = z.object({ identities: z.array(z.unknown()).min(1).max(1000) }).strict();

export const IDENTITY_LIST = {
  filters: {
    status: STATUSES,
    department: "string",
    title: "string",
    location: "string",
    managerId: "uuid",
    employeeId: "string",
    email: "string",
  },
  sort: ["employeeId", "firstName", "lastName", "email", "department", "title", "location", "status", "hireDate", "createdAt", "updatedAt"],
  search: ["employeeId", "firstName", "lastName", "displayName", "email"],
} as const;

const detail = {
  manager: { select: { id: true, employeeId: true, firstName: true, lastName: true, displayName: true } },
  accounts: {
    include: {
      application: { select: { id: true, key: true, name: true } },
      entitlements: { include: { entitlement: true } },
    },
  },
};

export function identitiesRouter(db: Db) {
  const r = Router();
  r.param("id", (_req, _res, next, id) => next(isUuid(id) ? undefined : notFoundError("Identity", id)));

  r.get("/", async (req, res) => {
    const { where, orderBy, skip, take, limit, offset } = parseList(req.query, IDENTITY_LIST);
    const [items, total] = await Promise.all([
      db.identity.findMany({ where, orderBy, skip, take }),
      db.identity.count({ where }),
    ]);
    res.json({ items, total, limit, offset });
  });

  r.post("/", async (req, res) => {
    const data = identityCreate.parse(req.body);
    const identity = await db.identity.create({ data });
    await audit(db, req, { action: "create", targetType: "identity", targetId: identity.id, after: identity });
    res.status(201).location(`${req.baseUrl}/${identity.id}`).json(identity);
  });

  // Create-or-update by employeeId. Existing identities accept partial records.
  r.post("/bulk", async (req, res) => {
    const { identities } = bulkBody.parse(req.body);
    const results: Record<string, unknown>[] = [];
    for (const [index, raw] of identities.entries()) {
      try {
        const partial = bulkItem.parse(raw);
        const existing = await db.identity.findUnique({ where: { employeeId: partial.employeeId } });
        if (existing) {
          const updated = await db.identity.update({ where: { id: existing.id }, data: partial });
          await audit(db, req, { action: "update", targetType: "identity", targetId: updated.id, before: existing, after: updated, message: "bulk" });
          results.push({ index, employeeId: partial.employeeId, id: updated.id, result: "updated" });
        } else {
          const created = await db.identity.create({ data: identityCreate.parse(raw) });
          await audit(db, req, { action: "create", targetType: "identity", targetId: created.id, after: created, message: "bulk" });
          results.push({ index, employeeId: partial.employeeId, id: created.id, result: "created" });
        }
      } catch (err) {
        const message = err instanceof z.ZodError ? z.prettifyError(err) : (err as Error).message;
        results.push({ index, employeeId: (raw as { employeeId?: unknown })?.employeeId ?? null, result: "failed", error: message });
      }
    }
    const count = (r: string) => results.filter((x) => x.result === r).length;
    res.json({ created: count("created"), updated: count("updated"), failed: count("failed"), results });
  });

  r.get("/:id", async (req, res) => {
    const identity = await db.identity.findUnique({ where: { id: req.params.id }, include: detail });
    if (!identity) throw notFoundError("Identity", req.params.id);
    res.json(identity);
  });

  r.patch("/:id", async (req, res) => {
    const data = identityUpdate.parse(req.body);
    if (data.managerId === req.params.id) throw new HttpError(400, "Validation failed", "an identity cannot be its own manager");
    const before = await db.identity.findUnique({ where: { id: req.params.id } });
    if (!before) throw notFoundError("Identity", req.params.id);
    const identity = await db.identity.update({ where: { id: before.id }, data });
    await audit(db, req, { action: "update", targetType: "identity", targetId: identity.id, before, after: identity });
    res.json(identity);
  });

  r.delete("/:id", async (req, res) => {
    const before = await db.identity.delete({ where: { id: req.params.id } });
    await audit(db, req, { action: "delete", targetType: "identity", targetId: before.id, before, message: "accounts are kept as orphans" });
    res.status(204).end();
  });

  return r;
}
