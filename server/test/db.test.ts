import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createDb } from "../src/db.js";

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)("database schema", () => {
  const db = createDb(url ?? "");
  const tag = randomUUID().slice(0, 8);

  afterAll(async () => {
    await db.application.deleteMany({ where: { key: `test-${tag}` } });
    await db.identity.deleteMany({ where: { employeeId: `T-${tag}` } });
    await db.$disconnect();
  });

  it("links identity, account and entitlement, and orphans accounts when the identity goes", async () => {
    const app = await db.application.create({ data: { key: `test-${tag}`, name: "Test App" } });
    const identity = await db.identity.create({
      data: { employeeId: `T-${tag}`, firstName: "Ada", lastName: "Lovelace", email: `ada-${tag}@example.test` },
    });
    const group = await db.entitlement.create({
      data: { applicationId: app.id, value: "Admins", privileged: true, sensitivity: "high" },
    });
    const account = await db.account.create({
      data: {
        applicationId: app.id,
        identityId: identity.id,
        nativeId: `ada-${tag}`,
        entitlements: { create: { entitlementId: group.id, birthright: true } },
      },
      include: { entitlements: true },
    });

    expect(account.status).toBe("enabled");
    expect(account.entitlements).toHaveLength(1);
    expect(identity.status).toBe("active");

    // A duplicate native ID in the same application is rejected.
    await expect(
      db.account.create({ data: { applicationId: app.id, nativeId: `ada-${tag}` } }),
    ).rejects.toThrow();

    await db.identity.delete({ where: { id: identity.id } });
    const orphan = await db.account.findUniqueOrThrow({ where: { id: account.id } });
    expect(orphan.identityId).toBeNull();
  });
});
