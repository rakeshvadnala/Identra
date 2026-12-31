import { Router } from "express";
import { requireScope } from "../auth.js";
import { audit } from "../audit.js";
import type { Config } from "../config.js";
import type { Db } from "../db.js";
import { seed } from "../seed.js";

/** Dashboard statistics, governance findings, system info and reset-to-sample-data. */
export function systemRouter(db: Db, config: Config, version: string) {
  const r = Router();

  r.get("/stats", async (_req, res) => {
    // One batched transaction: a single connection and one consistent snapshot, instead of ten pool connections.
    const [identityStatus, accountStatus, departments, apps, orphans, leaverGaps, inactiveEnabled, privileged, privilegedUnowned, recentEvents, perApp] = await db.$transaction([
      db.identity.groupBy({ by: ["status"], _count: true }),
      db.account.groupBy({ by: ["status"], _count: true }),
      db.identity.groupBy({ by: ["department"], _count: true, orderBy: { _count: { department: "desc" } } }),
      db.application.findMany({ select: { id: true, key: true, name: true, provisioningMode: true }, orderBy: { key: "asc" } }),
      db.account.count({ where: { identityId: null } }),
      db.account.count({ where: { status: "enabled", identity: { status: "terminated" } } }),
      db.account.count({ where: { status: "enabled", identity: { status: "inactive" } } }),
      db.accountEntitlement.count({ where: { entitlement: { privileged: true } } }),
      db.accountEntitlement.count({ where: { entitlement: { privileged: true }, account: { identityId: null } } }),
      db.lifecycleEvent.findMany({ where: { dryRun: false }, orderBy: { createdAt: "desc" }, take: 8, include: { identity: { select: { employeeId: true, firstName: true, lastName: true } }, _count: { select: { steps: true } } } }),
      db.account.groupBy({ by: ["applicationId", "status"], _count: true }),
    ]);
    const tally = (rows: { _count: number }[], key: string) => Object.fromEntries(rows.map((r: any) => [r[key] ?? "none", r._count]));
    res.json({
      identities: tally(identityStatus, "status"),
      accounts: tally(accountStatus, "status"),
      departments: departments.map((d) => ({ department: d.department ?? "No department", count: d._count })),
      applications: apps.map((a) => ({
        ...a,
        enabled: perApp.find((p) => p.applicationId === a.id && p.status === "enabled")?._count ?? 0,
        disabled: perApp.find((p) => p.applicationId === a.id && p.status === "disabled")?._count ?? 0,
      })),
      findings: { orphanedAccounts: orphans, terminatedWithEnabledAccounts: leaverGaps, inactiveWithEnabledAccounts: inactiveEnabled, privilegedAssignments: privileged, privilegedOnOrphanedAccounts: privilegedUnowned },
      recentEvents,
    });
  });

  r.get("/system", async (_req, res) => {
    const apps = await db.application.findMany({ select: { key: true, name: true }, orderBy: { key: "asc" } });
    res.json({ name: "Identra", version, environment: config.NODE_ENV, authMethods: config.AUTH_METHODS, scim: apps.map((a) => ({ ...a, path: `/scim/v2/${a.key}` })) });
  });

  r.post("/system/reset", requireScope("admin"), async (req, res) => {
    const counts = await seed(db);
    await audit(db, req, { action: "reset", targetType: "system", message: "replaced all data with the sample data set", after: counts });
    res.json(counts);
  });

  return r;
}
