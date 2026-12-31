import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed } from "../src/seed.js";
import { TEST_DB, testApp } from "./helpers.js";

describe.skipIf(!TEST_DB)("dashboard and system endpoints", () => {
  const { db, http } = testApp();
  beforeAll(() => seed(db));
  afterAll(() => db.$disconnect());

  it("reports status counts and governance findings", async () => {
    const res = await http().get("/api/v1/stats");
    expect(res.status).toBe(200);
    expect(res.body.identities).toEqual({ active: 23, inactive: 1, terminated: 2 });
    expect(res.body.findings).toMatchObject({ orphanedAccounts: 2, privilegedOnOrphanedAccounts: 2 });
    expect(res.body.applications.find((a: any) => a.key === "ad")).toMatchObject({ enabled: expect.any(Number), disabled: expect.any(Number) });
  });

  it("filters accounts by their owner's status", async () => {
    const res = await http().get("/api/v1/accounts?identityStatus=terminated");
    expect(res.status).toBe(200);
    expect(res.body.items.every((a: any) => a.identity.status === "terminated")).toBe(true);
    expect((await http().get("/api/v1/accounts?identityStatus=gone")).status).toBe(400);
  });

  it("describes the instance and lists SCIM endpoints", async () => {
    const res = await http().get("/api/v1/system");
    expect(res.body).toMatchObject({ name: "Identra", authMethods: ["none"] });
    expect(res.body.scim.map((s: any) => s.path)).toContain("/scim/v2/ad");
  });

  it("resets to the sample data and audits the reset", async () => {
    await http().post("/api/v1/identities").send({ employeeId: "X1", firstName: "X", lastName: "Y", email: "x1@identra.example" });
    const res = await http().post("/api/v1/system/reset");
    expect(res.body).toEqual({ identities: 26, applications: 4, accounts: 43, entitlements: 17 });
    expect(await db.identity.findUnique({ where: { employeeId: "X1" } })).toBeNull();
    expect((await http().get("/api/v1/audit?targetType=system")).body.total).toBe(1);
  });
});
