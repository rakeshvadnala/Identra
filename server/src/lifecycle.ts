// Joiner / mover / leaver / rehire simulation.
// Each event runs in one transaction and is recorded with every step and its result.
// A dry run executes the same code and rolls back, so the preview is exactly what would happen.
import { z } from "zod";
import type { AttributeDef } from "./attributes.js";
import { plain } from "./audit.js";
import type { Db, Tx } from "./db.js";
import type { Identity } from "./generated/prisma/client.js";
import { HttpError, notFoundError, toProblem } from "./http/errors.js";
import { identityCreate } from "./routes/identities.js";

export const LIFECYCLE_TYPES = ["joiner", "mover", "leaver", "rehire"] as const;
export type LifecycleType = (typeof LIFECYCLE_TYPES)[number];

/** Identity fields that birthright rule criteria may test. */
export const CRITERIA_FIELDS = ["department", "title", "location"] as const;

const who = { identityId: z.uuid().optional(), employeeId: z.string().min(1).optional() };
const changes = identityCreate.pick({ department: true, title: true, location: true, managerId: true, displayName: true, email: true, attributes: true }).partial();
export const LIFECYCLE_INPUTS = {
  joiner: identityCreate.omit({ status: true, terminationDate: true }),
  mover: z.object({ ...who, changes: changes.refine((c) => Object.keys(c).length > 0, "at least one change is required") }).strict(),
  leaver: z.object({ ...who, terminationDate: z.coerce.date().optional() }).strict(),
  rehire: z.object({ ...who, hireDate: z.coerce.date().optional(), changes: changes.optional() }).strict(),
};

interface Step {
  seq: number;
  action: string;
  result: "success" | "failure" | "skipped";
  message: string;
  applicationId?: string;
  accountId?: string;
  entitlementId?: string;
  detail?: unknown;
}
type Record_ = (s: Omit<Step, "seq" | "result"> & { result?: Step["result"] }) => void;

class DryRun extends Error {}
const conflict = (detail: string) => new HttpError(409, "Lifecycle rule violated", detail);
const today = () => new Date(new Date().toISOString().slice(0, 10));

export const criteriaMatch = (criteria: unknown, identity: Identity) =>
  Object.entries((criteria ?? {}) as Record<string, unknown>).every(([k, v]) => (identity as unknown as Record<string, unknown>)[k] === v);

/** Account attributes taken from the identity: built-ins plus schema attributes named like identity fields. */
function attributesFrom(schema: AttributeDef[], p: Identity): Record<string, unknown> {
  const source: Record<string, unknown> = { ...(p.attributes as object), ...p, givenName: p.firstName, familyName: p.lastName };
  const names = ["givenName", "familyName", "email", ...schema.map((d) => d.name)];
  return Object.fromEntries(names.filter((n) => source[n] !== undefined && source[n] !== null && typeof source[n] !== "object").map((n) => [n, source[n]]));
}

async function uniqueNativeId(tx: Tx, applicationId: string, p: Identity) {
  const base = `${p.firstName}.${p.lastName}`.toLowerCase().replace(/[^a-z0-9.]/g, "") || p.employeeId.toLowerCase();
  for (let i = 1; ; i++) {
    const candidate = i === 1 ? base : `${base}${i}`;
    if (!(await tx.account.findUnique({ where: { applicationId_nativeId: { applicationId, nativeId: candidate } } }))) return candidate;
  }
}

async function changeIdentity(tx: Tx, type: LifecycleType, input: any, before: Identity | null, record: Record_): Promise<Identity> {
  if (type === "joiner") {
    if (await tx.identity.findUnique({ where: { employeeId: input.employeeId } })) {
      throw conflict(`employee ${input.employeeId} already exists; use a rehire for a returning employee`);
    }
    const p = await tx.identity.create({ data: { ...input, status: "active", hireDate: input.hireDate ?? today() } });
    record({ action: "identity.create", message: `Created identity ${p.employeeId}`, detail: { employeeId: p.employeeId, department: p.department, title: p.title } });
    return p;
  }
  const p = before!;
  if (type === "mover") {
    if (p.status === "terminated") throw conflict("a terminated identity cannot move; rehire first");
    const after = await tx.identity.update({ where: { id: p.id }, data: input.changes });
    const diff = Object.fromEntries(Object.keys(input.changes).map((k) => [k, { from: (p as any)[k], to: (after as any)[k] }]));
    record({ action: "identity.update", message: `Updated ${Object.keys(diff).join(", ")}`, detail: diff });
    return after;
  }
  if (type === "leaver") {
    if (p.status === "terminated") throw conflict("the identity is already terminated");
    const after = await tx.identity.update({ where: { id: p.id }, data: { status: "terminated", terminationDate: input.terminationDate ?? today() } });
    record({ action: "identity.terminate", message: `Terminated ${p.employeeId}`, detail: { status: { from: p.status, to: "terminated" } } });
    return after;
  }
  if (p.status !== "terminated") throw conflict(`only terminated identities can be rehired (status is ${p.status})`);
  const after = await tx.identity.update({ where: { id: p.id }, data: { ...input.changes, status: "active", terminationDate: null, hireDate: input.hireDate ?? today() } });
  record({ action: "identity.rehire", message: `Rehired ${p.employeeId}`, detail: { status: { from: p.status, to: "active" }, ...(input.changes && { changes: input.changes }) } });
  return after;
}

/** Brings the identity's accounts and birthright access in line with the rules. */
async function reconcile(tx: Tx, type: LifecycleType, p: Identity, record: Record_) {
  const apps = await tx.application.findMany({
    where: { enabled: true },
    include: { birthrightRules: { where: { enabled: true }, include: { entitlements: true } } },
    orderBy: { key: "asc" },
  });
  const accounts = await tx.account.findMany({ where: { identityId: p.id }, include: { entitlements: { include: { entitlement: true } } } });

  for (const app of apps) {
    const account = accounts.find((a) => a.applicationId === app.id);
    const desired = new Map(
      p.status === "active" ? app.birthrightRules.filter((r) => criteriaMatch(r.criteria, p)).flatMap((r) => r.entitlements.map((e) => [e.id, e] as const)) : [],
    );
    if (!account && desired.size === 0) continue;
    const at = { applicationId: app.id };

    if (app.provisioningMode === "external") {
      record({
        ...at,
        action: "application.skip",
        result: "skipped",
        message: `${app.name} uses external provisioning; the IGA platform is expected to make these changes`,
        detail: { hasAccount: Boolean(account), birthright: [...desired.values()].map((e) => e.displayName ?? e.value) },
      });
      continue;
    }

    if (type === "leaver") {
      if (!account) continue;
      for (const m of account.entitlements.filter((m) => m.entitlement.privileged)) {
        await tx.accountEntitlement.delete({ where: { accountId_entitlementId: { accountId: account.id, entitlementId: m.entitlementId } } });
        record({ ...at, accountId: account.id, entitlementId: m.entitlementId, action: "entitlement.revoke", message: `Revoked privileged ${m.entitlement.displayName ?? m.entitlement.value} from ${account.nativeId}` });
      }
      if (app.leaverAction === "delete") {
        await tx.account.delete({ where: { id: account.id } });
        record({ ...at, accountId: account.id, action: "account.delete", message: `Deleted ${account.nativeId} in ${app.name}`, detail: { nativeId: account.nativeId } });
      } else if (account.status === "enabled") {
        await tx.account.update({ where: { id: account.id }, data: { status: "disabled" } });
        record({ ...at, accountId: account.id, action: "account.disable", message: `Disabled ${account.nativeId} in ${app.name}` });
      }
      continue;
    }

    // joiner, mover, rehire
    const mapped = attributesFrom(app.accountSchema as AttributeDef[], p);
    let acct = account;
    if (!acct) {
      if (desired.size === 0) continue;
      const nativeId = await uniqueNativeId(tx, app.id, p);
      acct = { ...(await tx.account.create({ data: { applicationId: app.id, identityId: p.id, nativeId, displayName: p.displayName ?? `${p.firstName} ${p.lastName}`, attributes: mapped as never } })), entitlements: [] };
      record({ ...at, accountId: acct.id, action: "account.create", message: `Created ${nativeId} in ${app.name}`, detail: { nativeId, attributes: mapped } });
    } else {
      if (acct.status === "disabled" && type === "rehire" && desired.size > 0) {
        await tx.account.update({ where: { id: acct.id }, data: { status: "enabled" } });
        record({ ...at, accountId: acct.id, action: "account.enable", message: `Re-enabled ${acct.nativeId} in ${app.name}` });
      }
      const old = acct.attributes as Record<string, unknown>;
      const changed = Object.fromEntries(Object.entries(mapped).filter(([k, v]) => old[k] !== v));
      if (Object.keys(changed).length) {
        await tx.account.update({ where: { id: acct.id }, data: { attributes: { ...old, ...changed } as never } });
        record({ ...at, accountId: acct.id, action: "account.update", message: `Updated ${Object.keys(changed).join(", ")} on ${acct.nativeId}`, detail: Object.fromEntries(Object.keys(changed).map((k) => [k, { from: old[k], to: changed[k] }])) });
      }
    }

    const held = new Map(acct.entitlements.map((m) => [m.entitlementId, m]));
    for (const [id, e] of desired) {
      if (held.has(id)) continue;
      await tx.accountEntitlement.create({ data: { accountId: acct.id, entitlementId: id, birthright: true } });
      record({ ...at, accountId: acct.id, entitlementId: id, action: "entitlement.grant", message: `Granted ${e.displayName ?? e.value} to ${acct.nativeId}` });
    }
    for (const [id, m] of held) {
      if (!m.birthright || desired.has(id)) continue;
      await tx.accountEntitlement.delete({ where: { accountId_entitlementId: { accountId: acct.id, entitlementId: id } } });
      record({ ...at, accountId: acct.id, entitlementId: id, action: "entitlement.revoke", message: `Revoked ${m.entitlement.displayName ?? m.entitlement.value} from ${acct.nativeId}: no birthright rule matches any more` });
    }
  }
}

async function findIdentity(db: Db, input: { identityId?: string; employeeId?: string }) {
  if (!input.identityId && !input.employeeId) throw new HttpError(400, "Validation failed", "identityId or employeeId is required");
  const p = await db.identity.findUnique({ where: input.identityId ? { id: input.identityId } : { employeeId: input.employeeId! } });
  if (!p) throw notFoundError("Identity", input.identityId ?? input.employeeId!);
  return p;
}

export const eventInclude = {
  steps: { orderBy: { seq: "asc" as const } },
  identity: { select: { id: true, employeeId: true, firstName: true, lastName: true, status: true } },
};

/** Runs one lifecycle event and returns the stored event with its steps. */
export async function runLifecycle(db: Db, type: LifecycleType, body: unknown, opts: { dryRun: boolean; actor: string }) {
  const input = LIFECYCLE_INPUTS[type].parse(body) as any;
  const before = type === "joiner" ? null : await findIdentity(db, input);
  const steps: Step[] = [];
  const record: Record_ = (s) => steps.push({ seq: steps.length + 1, result: "success", ...s });
  let after: Identity | null = null;
  let error: string | null = null;

  try {
    await db.$transaction(
      async (tx) => {
        after = await changeIdentity(tx, type, input, before, record);
        await reconcile(tx, type, after, record);
        if (opts.dryRun) throw new DryRun();
      },
      { timeout: 30_000 },
    );
  } catch (err) {
    if (!(err instanceof DryRun)) {
      // Never store raw database errors: they can carry internals. Unknown failures still reach the error log.
      const p = toProblem(err);
      if (!p) throw err;
      error = p.detail ?? p.title;
      for (const s of steps) if (s.result === "success") Object.assign(s, { result: "skipped", message: `${s.message} (rolled back)` });
      record({ action: "error", result: "failure", message: error });
      after = null;
    }
  }

  const committed = !opts.dryRun && !error;
  const event = await db.lifecycleEvent.create({
    data: {
      type,
      identityId: before?.id ?? (committed ? (after as Identity | null)?.id : null) ?? null,
      status: error ? "failed" : "success",
      dryRun: opts.dryRun,
      actor: opts.actor,
      input: plain(body) ?? {},
      before: plain(before),
      after: plain(after),
      error,
      completedAt: new Date(),
      steps: { create: steps.map(({ detail, ...s }) => ({ ...s, detail: plain(detail) })) },
    },
    include: eventInclude,
  });
  if (committed) {
    await db.auditLog.create({
      data: { actor: opts.actor, source: "lifecycle", action: type, targetType: "identity", targetId: event.identityId, before: plain(before), after: plain(after), success: true, message: `lifecycle event ${event.id}: ${steps.length} steps` },
    });
  }
  return event;
}
