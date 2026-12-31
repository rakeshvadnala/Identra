import { Router } from "express";
import { z } from "zod";
import { audit } from "../audit.js";
import { type AttributeDef, attributesInput, checkAttributes } from "../attributes.js";
import type { Db, Tx } from "../db.js";
import { HttpError, notFoundError } from "../http/errors.js";
import { isUuid, parseList } from "../http/list.js";
import { hashSecret } from "../password.js";

const create = z
  .object({
    applicationId: z.uuid(),
    identityId: z.uuid().nullish(),
    nativeId: z.string().trim().min(1).max(256),
    displayName: z.string().trim().max(200).nullish(),
    status: z.enum(["enabled", "disabled"]).optional(),
    password: z.string().min(1).max(256).optional(),
    attributes: attributesInput.optional(),
    entitlementIds: z.array(z.uuid()).max(1000).optional(),
  })
  .strict();
// attributes are merged on update; a null value removes that attribute.
const update = create.omit({ applicationId: true, entitlementIds: true }).partial();
export const grantBody = z.object({ entitlementIds: z.array(z.uuid()).min(1).max(1000) }).strict();

const LIST = {
  filters: { applicationId: "uuid", identityId: "uuid", status: ["enabled", "disabled"], nativeId: "string" },
  sort: ["nativeId", "displayName", "status", "createdAt", "updatedAt"],
  search: ["nativeId", "displayName"],
} as const;

export const accountDetail = {
  application: { select: { id: true, key: true, name: true } },
  identity: { select: { id: true, employeeId: true, firstName: true, lastName: true, email: true, status: true } },
  entitlements: { include: { entitlement: true } },
};

export function invalid(detail: string): never {
  throw new HttpError(400, "Validation failed", detail);
}

export function validateAttributes(schema: unknown, attrs: Record<string, unknown>) {
  const errors = checkAttributes(schema as AttributeDef[], attrs);
  if (errors.length) invalid(errors.join("; "));
}

/** Rejects entitlement IDs that don't exist in the account's application. */
export async function assertEntitlementsInApp(db: Db | Tx, applicationId: string, ids: string[]) {
  const found = await db.entitlement.count({ where: { id: { in: ids }, applicationId } });
  if (found !== new Set(ids).size) invalid("every entitlement must exist and belong to the account's application");
}

const merge = (old: unknown, patch: Record<string, unknown>) => {
  const out: Record<string, unknown> = { ...(old as Record<string, unknown>), ...patch };
  for (const k of Object.keys(out)) if (out[k] === null) delete out[k];
  return out;
};

export function accountsRouter(db: Db) {
  const r = Router();
  r.param("id", (_req, _res, next, id) => next(isUuid(id) ? undefined : notFoundError("Account", id)));

  async function load(id: string) {
    const account = await db.account.findUnique({ where: { id }, include: { application: true } });
    if (!account) throw notFoundError("Account", id);
    return account;
  }

  r.get("/", async (req, res) => {
    const { where, orderBy, skip, take, limit, offset } = parseList(req.query, LIST);
    const ent = req.query.entitlementId;
    if (ent !== undefined) {
      if (typeof ent !== "string" || !isUuid(ent)) throw new HttpError(400, "Invalid query parameter", "entitlementId must be a UUID");
      where.entitlements = { some: { entitlementId: ent } };
    }
    const owner = req.query.identityStatus;
    if (owner !== undefined) {
      if (owner !== "active" && owner !== "inactive" && owner !== "terminated") throw new HttpError(400, "Invalid query parameter", "identityStatus must be active, inactive or terminated");
      where.identity = { status: owner };
    }
    const [items, total] = await Promise.all([
      db.account.findMany({ where, orderBy, skip, take, include: { application: accountDetail.application, identity: accountDetail.identity } }),
      db.account.count({ where }),
    ]);
    res.json({ items, total, limit, offset });
  });

  // Provisioning: create an account, optionally with entitlements.
  r.post("/", async (req, res) => {
    const { password, entitlementIds = [], ...data } = create.parse(req.body);
    const app = await db.application.findUnique({ where: { id: data.applicationId } });
    if (!app) invalid(`application ${data.applicationId} does not exist`);
    validateAttributes(app.accountSchema, data.attributes ?? {});
    if (entitlementIds.length) await assertEntitlementsInApp(db, app.id, entitlementIds);
    const account = await db.account.create({
      data: {
        ...data,
        passwordHash: password ? await hashSecret(password) : null,
        entitlements: { create: [...new Set(entitlementIds)].map((entitlementId) => ({ entitlementId })) },
      },
      include: accountDetail,
    });
    await audit(db, req, { action: "provision", targetType: "account", targetId: account.id, after: account });
    res.status(201).location(`${req.baseUrl}/${account.id}`).json(account);
  });

  r.get("/:id", async (req, res) => {
    const account = await db.account.findUnique({ where: { id: req.params.id }, include: accountDetail });
    if (!account) throw notFoundError("Account", req.params.id);
    res.json(account);
  });

  r.patch("/:id", async (req, res) => {
    const { password, attributes, ...data } = update.parse(req.body);
    const before = await load(req.params.id);
    const merged = attributes ? merge(before.attributes, attributes) : undefined;
    if (merged) validateAttributes(before.application.accountSchema, merged);
    const account = await db.account.update({
      where: { id: before.id },
      data: { ...data, ...(merged && { attributes: merged as never }), ...(password && { passwordHash: await hashSecret(password) }) },
      include: accountDetail,
    });
    const { application: _a, ...beforePlain } = before;
    await audit(db, req, { action: "update", targetType: "account", targetId: account.id, before: beforePlain, after: account });
    res.json(account);
  });

  // Deprovisioning: delete the account.
  r.delete("/:id", async (req, res) => {
    const before = await db.account.delete({ where: { id: req.params.id } });
    await audit(db, req, { action: "deprovision", targetType: "account", targetId: before.id, before });
    res.status(204).end();
  });

  for (const action of ["enable", "disable"] as const) {
    r.post(`/:id/${action}`, async (req, res) => {
      const before = await load(req.params.id);
      const account = await db.account.update({
        where: { id: before.id },
        data: { status: action === "enable" ? "enabled" : "disabled" },
        include: accountDetail,
      });
      await audit(db, req, { action, targetType: "account", targetId: account.id, before: { status: before.status }, after: { status: account.status } });
      res.json(account);
    });
  }

  r.post("/:id/entitlements", async (req, res) => {
    const { entitlementIds } = grantBody.parse(req.body);
    const account = await load(req.params.id);
    await assertEntitlementsInApp(db, account.applicationId, entitlementIds);
    const { count } = await db.accountEntitlement.createMany({
      data: entitlementIds.map((entitlementId) => ({ accountId: account.id, entitlementId })),
      skipDuplicates: true,
    });
    await audit(db, req, { action: "grant", targetType: "account", targetId: account.id, after: { entitlementIds } });
    res.json({ granted: count, account: await db.account.findUnique({ where: { id: account.id }, include: accountDetail }) });
  });

  r.delete("/:id/entitlements/:entitlementId", async (req, res) => {
    const { count } = await db.accountEntitlement.deleteMany({
      where: { accountId: req.params.id, entitlementId: isUuid(req.params.entitlementId) ? req.params.entitlementId : undefined },
    });
    if (!isUuid(req.params.entitlementId) || count === 0) {
      throw new HttpError(404, "Not Found", "the account does not have that entitlement");
    }
    await audit(db, req, { action: "revoke", targetType: "account", targetId: req.params.id, before: { entitlementId: req.params.entitlementId } });
    res.status(204).end();
  });

  return r;
}

export { create as accountsCreate, update as accountsUpdate };
export { LIST as accountsList };
