// SCIM 2.0 service for one application, mounted at /scim/v2/:appKey.
// A SCIM User is an account in that application; a SCIM Group is a group entitlement.
import { type ErrorRequestHandler, type Request, type RequestHandler, type Response, Router } from "express";
import type { Logger } from "pino";
import { z } from "zod";
import { audit } from "../audit.js";
import type { Db, Tx } from "../db.js";
import type { Application } from "../generated/prisma/client.js";
import { toProblem } from "../http/errors.js";
import { isUuid } from "../http/list.js";
import { hashSecret } from "../password.js";
import { validateAttributes } from "../routes/accounts.js";
import { ScimError, matches, parseFilter } from "./filter.js";
import { applyPatch } from "./patch.js";
import { ACCOUNT_EXT, ENTERPRISE, ERROR, GROUP, LIST, USER, resourceTypes, schemasFor, serviceProviderConfig } from "./schemas.js";

type Obj = Record<string, unknown>;

const send = (res: Response, status: number, body: unknown) => res.status(status).type("application/scim+json").send(JSON.stringify(body));
const notFound = (what: string, id: string) => new ScimError(404, `${what} ${id} not found`);
const badValue = (detail: string) => new ScimError(400, detail, "invalidValue");
const get = (o: Obj, name: string) => o[Object.keys(o).find((k) => k.toLowerCase() === name.toLowerCase()) ?? name];
const compact = (o: Obj) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""));

const accountInclude = {
  identity: { include: { manager: { select: { employeeId: true, firstName: true, lastName: true, displayName: true } } } },
  entitlements: { include: { entitlement: true } },
} as const;
const groupInclude = { members: { include: { account: { select: { id: true, nativeId: true, displayName: true } } } } } as const;

type AccountRow = Awaited<ReturnType<typeof loadAccounts>>[number];
type GroupRow = Awaited<ReturnType<typeof loadGroups>>[number];
function loadAccounts(db: Db | Tx, applicationId: string, id?: string) {
  return db.account.findMany({ where: { applicationId, ...(id && { id }) }, include: accountInclude, orderBy: { createdAt: "asc" } });
}
function loadGroups(db: Db | Tx, applicationId: string, id?: string) {
  return db.entitlement.findMany({ where: { applicationId, type: "group", ...(id && { id }) }, include: groupInclude, orderBy: { createdAt: "asc" } });
}

const meta = (resourceType: string, row: { createdAt: Date; updatedAt: Date }, location: string) => ({
  resourceType,
  created: row.createdAt.toISOString(),
  lastModified: row.updatedAt.toISOString(),
  location,
});

function toUser(a: AccountRow, base: string): Obj {
  const { givenName, familyName, email, externalId, ...ext } = a.attributes as Obj;
  const idn = a.identity;
  const ents = a.entitlements.map((m) => m.entitlement);
  const ref = (e: (typeof ents)[number]) => ({ value: e.id, display: e.displayName ?? e.value, type: e.type });
  const mail = email ?? idn?.email;
  return {
    schemas: [USER, ...(idn ? [ENTERPRISE] : []), ACCOUNT_EXT],
    id: a.id,
    externalId,
    userName: a.nativeId,
    name: compact({ givenName: givenName ?? idn?.firstName, familyName: familyName ?? idn?.lastName }),
    displayName: a.displayName ?? undefined,
    emails: mail ? [{ value: mail, type: "work", primary: true }] : [],
    active: a.status === "enabled",
    groups: ents.filter((e) => e.type === "group").map((e) => ({ ...ref(e), $ref: `${base}/Groups/${e.id}` })),
    roles: ents.filter((e) => e.type === "role").map(ref),
    entitlements: ents.filter((e) => e.type !== "group" && e.type !== "role").map(ref),
    ...(idn && {
      [ENTERPRISE]: compact({
        employeeNumber: idn.employeeId,
        department: idn.department,
        manager: idn.manager ? { value: idn.manager.employeeId, displayName: idn.manager.displayName ?? `${idn.manager.firstName} ${idn.manager.lastName}` } : undefined,
      }),
    }),
    [ACCOUNT_EXT]: ext,
    meta: meta("User", a, `${base}/Users/${a.id}`),
  };
}

function toGroup(e: GroupRow, base: string): Obj {
  return {
    schemas: [GROUP],
    id: e.id,
    externalId: (e.attributes as Obj).externalId,
    displayName: e.displayName ?? e.value,
    members: e.members.map((m) => ({ value: m.accountId, display: m.account.displayName ?? m.account.nativeId, type: "User", $ref: `${base}/Users/${m.accountId}` })),
    meta: meta("Group", e, `${base}/Groups/${e.id}`),
  };
}

/** Applies ?attributes= and ?excludedAttributes= to top-level attributes. */
function project(resource: Obj, req: Request): Obj {
  const list = (p: unknown) => (typeof p === "string" && p ? p.split(",").map((s) => s.trim().split(".")[0]!.toLowerCase()) : null);
  const only = list(req.query.attributes);
  const excluded = list(req.query.excludedAttributes);
  const always = ["schemas", "id", "meta"];
  return Object.fromEntries(
    Object.entries(resource).filter(([k]) => {
      const key = k.toLowerCase();
      if (always.includes(key)) return true;
      if (only) return only.some((a) => a === key || a.startsWith(`${key}:`));
      return !excluded?.includes(key);
    }),
  );
}

const paging = z.object({
  startIndex: z.coerce.number().int().catch(1).transform((n) => Math.max(1, n)),
  count: z.coerce.number().int().catch(100).transform((n) => Math.min(1000, Math.max(0, n))),
});

function listResponse(req: Request, res: Response, all: Obj[]) {
  const { startIndex, count } = paging.parse(req.query);
  const filter = typeof req.query.filter === "string" && req.query.filter.trim() ? parseFilter(req.query.filter) : null;
  // shortcut: filters and pages in memory over the whole application, fine for simulation-sized data (thousands); translate filters to SQL if apps grow past that.
  const hits = filter ? all.filter((r) => matches(filter, r)) : all;
  const page = hits.slice(startIndex - 1, startIndex - 1 + count);
  send(res, 200, { schemas: [LIST], totalResults: hits.length, startIndex, itemsPerPage: page.length, Resources: page.map((r) => project(r, req)) });
}

/** Entitlement IDs named by SCIM roles/entitlements values (ID or native value). */
async function resolveRefs(tx: Tx, app: Application, refs: unknown, roles: boolean): Promise<string[]> {
  if (!Array.isArray(refs)) throw badValue(`${roles ? "roles" : "entitlements"} must be an array`);
  const values = refs.map((r) => String((r as Obj)?.value ?? r));
  const typeWhere = roles ? { type: "role" } : { type: { notIn: ["group", "role"] } };
  const found = await tx.entitlement.findMany({
    where: { applicationId: app.id, ...typeWhere, OR: [{ id: { in: values.filter(isUuid) } }, { value: { in: values } }] },
  });
  const missing = values.filter((v) => !found.some((e) => e.id === v || e.value === v));
  if (missing.length) throw badValue(`unknown ${roles ? "roles" : "entitlements"}: ${missing.join(", ")}`);
  return found.map((e) => e.id);
}

/** Makes an account's memberships of one entitlement class exactly `desired`. */
async function syncAccountEntitlements(tx: Tx, accountId: string, typeWhere: Obj, desired: string[]) {
  const current = (await tx.accountEntitlement.findMany({ where: { accountId, entitlement: typeWhere }, select: { entitlementId: true } })).map((m) => m.entitlementId);
  await tx.accountEntitlement.deleteMany({ where: { accountId, entitlementId: { in: current.filter((id) => !desired.includes(id)) } } });
  await tx.accountEntitlement.createMany({ data: desired.filter((id) => !current.includes(id)).map((entitlementId) => ({ accountId, entitlementId })), skipDuplicates: true });
}

async function syncGroupMembers(tx: Tx, app: Application, entitlementId: string, members: unknown) {
  if (members === undefined) return;
  if (!Array.isArray(members)) throw badValue("members must be an array");
  const ids = [...new Set(members.map((m) => String((m as Obj)?.value ?? "")))];
  if (ids.some((id) => !isUuid(id)) || (await tx.account.count({ where: { id: { in: ids }, applicationId: app.id } })) !== ids.length) {
    throw badValue("every member must be a User of this application");
  }
  const current = (await tx.accountEntitlement.findMany({ where: { entitlementId }, select: { accountId: true } })).map((m) => m.accountId);
  await tx.accountEntitlement.deleteMany({ where: { entitlementId, accountId: { in: current.filter((id) => !ids.includes(id)) } } });
  await tx.accountEntitlement.createMany({ data: ids.filter((id) => !current.includes(id)).map((accountId) => ({ accountId, entitlementId })), skipDuplicates: true });
}

/** Reads the writable parts of a SCIM User. */
function fromUser(body: unknown) {
  if (!body || typeof body !== "object") throw badValue("body must be a SCIM User");
  const b = body as Obj;
  const userName = get(b, "userName");
  if (typeof userName !== "string" || !userName.trim()) throw badValue("userName is required");
  const name = (get(b, "name") ?? {}) as Obj;
  const emails = get(b, "emails");
  const primary = Array.isArray(emails) ? ((emails as Obj[]).find((e) => e?.primary === true) ?? emails[0]) : undefined;
  const active = get(b, "active");
  const password = get(b, "password");
  const ext = (get(b, ACCOUNT_EXT) ?? {}) as Obj;
  return {
    nativeId: userName.trim(),
    displayName: typeof get(b, "displayName") === "string" ? (get(b, "displayName") as string) : null,
    // Some clients send "True"/"False" strings.
    status: active === undefined || active === true || String(active).toLowerCase() === "true" ? ("enabled" as const) : ("disabled" as const),
    attributes: compact({ ...ext, givenName: get(name, "givenName"), familyName: get(name, "familyName"), email: (primary as Obj | undefined)?.value, externalId: get(b, "externalId") }),
    password: typeof password === "string" && password ? password : undefined,
    roles: get(b, "roles"),
    entitlements: get(b, "entitlements"),
  };
}

export function scimRouter(db: Db, logger: Logger, auth: RequestHandler) {
  const r = Router({ mergeParams: true });
  // Inside this router so that 401 and 403 come back in the SCIM error format.
  r.use(auth);

  r.use(async (req, res, next) => {
    const app = await db.application.findUnique({ where: { key: (req.params as Obj).appKey as string } });
    if (!app) throw new ScimError(404, `No SCIM service for application ${(req.params as Obj).appKey}`);
    res.locals.app = app;
    // req.host honours X-Forwarded-Host behind a trusted proxy (Render, Codespaces); the Host header may be internal.
    res.locals.base = `${req.protocol}://${req.host}${req.baseUrl}`;
    next();
  });
  const ctx = (res: Response) => ({ app: res.locals.app as Application, base: res.locals.base as string });

  r.get("/ServiceProviderConfig", (_req, res) => send(res, 200, serviceProviderConfig(ctx(res).base, res.locals.authSchemes ?? [])));
  r.get("/ResourceTypes", (_req, res) => {
    const all = resourceTypes(ctx(res).base);
    send(res, 200, { schemas: [LIST], totalResults: all.length, startIndex: 1, itemsPerPage: all.length, Resources: all });
  });
  r.get("/ResourceTypes/:id", (req, res) => {
    const found = resourceTypes(ctx(res).base).find((t) => t.id === req.params.id);
    if (!found) throw notFound("ResourceType", req.params.id);
    send(res, 200, found);
  });
  r.get("/Schemas", (_req, res) => {
    const { app, base } = ctx(res);
    const all = schemasFor(app.accountSchema as never, base);
    send(res, 200, { schemas: [LIST], totalResults: all.length, startIndex: 1, itemsPerPage: all.length, Resources: all });
  });
  r.get("/Schemas/:id", (req, res) => {
    const { app, base } = ctx(res);
    const found = schemasFor(app.accountSchema as never, base).find((s) => s.id === req.params.id);
    if (!found) throw notFound("Schema", req.params.id);
    send(res, 200, found);
  });

  // ---- Users ----
  async function loadUser(app: Application, id: string, tx: Db | Tx = db) {
    const [row] = isUuid(id) ? await loadAccounts(tx, app.id, id) : [];
    if (!row) throw notFound("User", id);
    return row;
  }

  /** Writes a SCIM User onto an account (PUT semantics). */
  async function saveUser(req: Request, app: Application, body: unknown, existing?: AccountRow) {
    const input = fromUser(body);
    validateAttributes(app.accountSchema, input.attributes);
    const passwordHash = input.password ? await hashSecret(input.password) : undefined;
    let identityId: string | null | undefined;
    if (!existing) {
      // Correlate a new account to an identity by employee number, then by email.
      const ent = (get(body as Obj, ENTERPRISE) ?? {}) as Obj;
      const byNumber = typeof ent.employeeNumber === "string" ? await db.identity.findUnique({ where: { employeeId: ent.employeeNumber } }) : null;
      const email = input.attributes.email;
      const byEmail = !byNumber && typeof email === "string" ? await db.identity.findFirst({ where: { email: { equals: email, mode: "insensitive" } } }) : null;
      identityId = (byNumber ?? byEmail)?.id ?? null;
    }
    const id = await db.$transaction(async (tx) => {
      const data = { nativeId: input.nativeId, displayName: input.displayName, status: input.status, attributes: input.attributes as never, ...(passwordHash && { passwordHash }) };
      const account = existing
        ? await tx.account.update({ where: { id: existing.id }, data })
        : await tx.account.create({ data: { ...data, applicationId: app.id, identityId } });
      if (input.roles !== undefined) await syncAccountEntitlements(tx, account.id, { type: "role" }, await resolveRefs(tx, app, input.roles, true));
      if (input.entitlements !== undefined) {
        await syncAccountEntitlements(tx, account.id, { type: { notIn: ["group", "role"] } }, await resolveRefs(tx, app, input.entitlements, false));
      }
      return account.id;
    });
    const saved = await loadUser(app, id);
    await audit(db, req, {
      action: existing ? "update" : "provision",
      targetType: "account",
      targetId: id,
      before: existing && toUser(existing, ""),
      after: toUser(saved, ""),
    });
    return saved;
  }

  r.get("/Users", async (req, res) => {
    const { app, base } = ctx(res);
    listResponse(req, res, (await loadAccounts(db, app.id)).map((a) => toUser(a, base)));
  });
  r.get("/Users/:id", async (req, res) => {
    const { app, base } = ctx(res);
    send(res, 200, project(toUser(await loadUser(app, req.params.id), base), req));
  });
  r.post("/Users", async (req, res) => {
    const { app, base } = ctx(res);
    const user = toUser(await saveUser(req, app, req.body), base);
    res.location((user.meta as Obj).location as string);
    send(res, 201, user);
  });
  r.put("/Users/:id", async (req, res) => {
    const { app, base } = ctx(res);
    send(res, 200, toUser(await saveUser(req, app, req.body, await loadUser(app, req.params.id)), base));
  });
  r.patch("/Users/:id", async (req, res) => {
    const { app, base } = ctx(res);
    const existing = await loadUser(app, req.params.id);
    const resource = toUser(existing, base);
    applyPatch(resource, req.body);
    send(res, 200, toUser(await saveUser(req, app, resource, existing), base));
  });
  r.delete("/Users/:id", async (req, res) => {
    const { app } = ctx(res);
    const existing = await loadUser(app, req.params.id);
    await db.account.delete({ where: { id: existing.id } });
    await audit(db, req, { action: "deprovision", targetType: "account", targetId: existing.id, before: toUser(existing, "") });
    res.status(204).end();
  });

  // ---- Groups ----
  async function loadGroup(app: Application, id: string) {
    const [row] = isUuid(id) ? await loadGroups(db, app.id, id) : [];
    if (!row) throw notFound("Group", id);
    return row;
  }

  async function saveGroup(req: Request, app: Application, body: unknown, existing?: GroupRow) {
    if (!body || typeof body !== "object") throw badValue("body must be a SCIM Group");
    const displayName = get(body as Obj, "displayName");
    if (typeof displayName !== "string" || !displayName.trim()) throw badValue("displayName is required");
    const externalId = get(body as Obj, "externalId");
    const attributes = compact({ ...(existing?.attributes as Obj), externalId });
    const id = await db.$transaction(async (tx) => {
      const ent = existing
        ? await tx.entitlement.update({ where: { id: existing.id }, data: { displayName: displayName.trim(), attributes: attributes as never } })
        : await tx.entitlement.create({ data: { applicationId: app.id, type: "group", value: displayName.trim(), displayName: displayName.trim(), attributes: attributes as never } });
      await syncGroupMembers(tx, app, ent.id, get(body as Obj, "members") ?? (existing ? [] : undefined));
      return ent.id;
    });
    const saved = await loadGroup(app, id);
    await audit(db, req, { action: existing ? "update" : "create", targetType: "entitlement", targetId: id, before: existing && toGroup(existing, ""), after: toGroup(saved, "") });
    return saved;
  }

  r.get("/Groups", async (req, res) => {
    const { app, base } = ctx(res);
    listResponse(req, res, (await loadGroups(db, app.id)).map((g) => toGroup(g, base)));
  });
  r.get("/Groups/:id", async (req, res) => {
    const { app, base } = ctx(res);
    send(res, 200, project(toGroup(await loadGroup(app, req.params.id), base), req));
  });
  r.post("/Groups", async (req, res) => {
    const { app, base } = ctx(res);
    const group = toGroup(await saveGroup(req, app, req.body), base);
    res.location((group.meta as Obj).location as string);
    send(res, 201, group);
  });
  r.put("/Groups/:id", async (req, res) => {
    const { app, base } = ctx(res);
    send(res, 200, toGroup(await saveGroup(req, app, req.body, await loadGroup(app, req.params.id)), base));
  });
  r.patch("/Groups/:id", async (req, res) => {
    const { app, base } = ctx(res);
    const existing = await loadGroup(app, req.params.id);
    const resource = toGroup(existing, base);
    applyPatch(resource, req.body);
    send(res, 200, toGroup(await saveGroup(req, app, resource, existing), base));
  });
  r.delete("/Groups/:id", async (req, res) => {
    const { app } = ctx(res);
    const existing = await loadGroup(app, req.params.id);
    await db.entitlement.delete({ where: { id: existing.id } });
    await audit(db, req, { action: "delete", targetType: "entitlement", targetId: existing.id, before: toGroup(existing, "") });
    res.status(204).end();
  });

  r.use(() => {
    throw new ScimError(404, "Unknown SCIM endpoint");
  });

  const errors: ErrorRequestHandler = (err, req, res, _next) => {
    if (err instanceof ScimError) {
      return send(res, err.status, { schemas: [ERROR], status: String(err.status), ...(err.scimType && { scimType: err.scimType }), detail: err.message });
    }
    let p = toProblem(err);
    if (!p) {
      logger.error({ err, path: req.path }, "unhandled SCIM error");
      p = { status: 500, title: "Internal Server Error" };
    }
    const scimType = p.status === 409 ? "uniqueness" : p.status === 400 ? "invalidValue" : undefined;
    send(res, p.status, { schemas: [ERROR], status: String(p.status), ...(scimType && { scimType }), detail: p.detail ?? p.title });
  };
  r.use(errors);
  return r;
}
