import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed } from "../src/seed.js";
import { TEST_DB, testApp } from "./helpers.js";

describe.skipIf(!TEST_DB)("REST API", () => {
  const { db, http } = testApp();
  beforeAll(() => seed(db));
  afterAll(() => db.$disconnect());

  describe("identities", () => {
    it("lists with paging, filters, search and sort", async () => {
      const page = await http().get("/api/v1/identities?limit=5&offset=0");
      expect(page.status).toBe(200);
      expect(page.body).toMatchObject({ total: 26, limit: 5, offset: 0 });
      expect(page.body.items).toHaveLength(5);

      const finance = await http().get("/api/v1/identities?department=Finance&status=active");
      expect(finance.body.items.every((i: any) => i.department === "Finance" && i.status === "active")).toBe(true);
      expect(finance.body.total).toBe(4);

      const sorted = await http().get("/api/v1/identities?sort=-employeeId&limit=1");
      expect(sorted.body.items[0].employeeId).toBe("E1025");

      const search = await http().get("/api/v1/identities?q=e1000");
      expect(search.body.total).toBe(1);
    });

    it("rejects unknown sort fields, bad enum values and bad paging", async () => {
      expect((await http().get("/api/v1/identities?sort=password")).status).toBe(400);
      expect((await http().get("/api/v1/identities?status=gone")).status).toBe(400);
      expect((await http().get("/api/v1/identities?limit=0")).status).toBe(400);
    });

    it("creates, reads, updates and deletes", async () => {
      const created = await http()
        .post("/api/v1/identities")
        .send({ employeeId: "T100", firstName: "Test", lastName: "Person", email: "test.person@identra.example", department: "Finance", hireDate: "2026-01-15" });
      expect(created.status).toBe(201);
      expect(created.headers.location).toBe(`/api/v1/identities/${created.body.id}`);
      expect(created.body.status).toBe("active");

      const unknownKey = await http().post("/api/v1/identities").send({ employeeId: "T101", firstName: "A", lastName: "B", email: "t101@identra.example", nickname: "x" });
      expect(unknownKey.status).toBe(400);
      const dup = await http().post("/api/v1/identities").send({ employeeId: "T100", firstName: "A", lastName: "B", email: "other@identra.example" });
      expect(dup.status).toBe(409);

      const patched = await http().patch(`/api/v1/identities/${created.body.id}`).send({ title: "Analyst", status: "inactive" });
      expect(patched.body).toMatchObject({ title: "Analyst", status: "inactive", department: "Finance" });

      const got = await http().get(`/api/v1/identities/${created.body.id}`);
      expect(got.body.accounts).toEqual([]);

      expect((await http().delete(`/api/v1/identities/${created.body.id}`)).status).toBe(204);
      expect((await http().get(`/api/v1/identities/${created.body.id}`)).status).toBe(404);
      expect((await http().get("/api/v1/identities/not-a-uuid")).status).toBe(404);
    });

    it("returns validation errors as problem details", async () => {
      const res = await http().post("/api/v1/identities").send({ employeeId: "X", email: "nope" });
      expect(res.status).toBe(400);
      expect(res.headers["content-type"]).toMatch(/problem\+json/);
      expect(res.body.errors.map((e: any) => e.path)).toEqual(expect.arrayContaining(["email", "firstName", "lastName"]));
    });

    it("bulk creates and partially updates by employeeId", async () => {
      const res = await http()
        .post("/api/v1/identities/bulk")
        .send({
          identities: [
            { employeeId: "B1", firstName: "Bulk", lastName: "One", email: "bulk.one@identra.example" },
            { employeeId: "E1001", title: "Principal Engineer" },
            { employeeId: "B2", firstName: "Missing email" },
          ],
        });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ created: 1, updated: 1, failed: 1 });
      expect(res.body.results[2]).toMatchObject({ index: 2, result: "failed" });
      const e1001 = await http().get("/api/v1/identities?employeeId=E1001");
      expect(e1001.body.items[0]).toMatchObject({ title: "Principal Engineer", department: "Engineering" });
    });

    it("shows an identity's accounts with their application and entitlements", async () => {
      const { body } = await http().get("/api/v1/identities?employeeId=E1006");
      const detail = await http().get(`/api/v1/identities/${body.items[0].id}`);
      const keys = detail.body.accounts.map((a: any) => a.application.key).sort();
      expect(keys).toEqual(["ad", "payroll"]);
      expect(detail.body.manager.employeeId).toBe("E1000");
    });
  });

  describe("applications, accounts and entitlements", () => {
    let appId: string;
    let groupId: string;

    it("creates an application with a schema and enforces it on accounts", async () => {
      const app = await http()
        .post("/api/v1/applications")
        .send({ key: "erp", name: "ERP", accountSchema: [{ name: "costCenter", required: true }, { name: "level", type: "number" }] });
      expect(app.status).toBe(201);
      appId = app.body.id;
      expect((await http().get("/api/v1/applications/erp/schema")).body.accountSchema[0]).toMatchObject({ name: "costCenter", type: "string", required: true });

      const missing = await http().post("/api/v1/accounts").send({ applicationId: appId, nativeId: "u1" });
      expect(missing.status).toBe(400);
      expect(missing.body.detail).toMatch(/costCenter: required/);
      const wrongType = await http().post("/api/v1/accounts").send({ applicationId: appId, nativeId: "u1", attributes: { costCenter: "A", level: "high" } });
      expect(wrongType.body.detail).toMatch(/level: must be number/);
      const unknown = await http().post("/api/v1/accounts").send({ applicationId: appId, nativeId: "u1", attributes: { costCenter: "A", shoeSize: 9 } });
      expect(unknown.body.detail).toMatch(/shoeSize: not in the application schema/);
    });

    it("provisions an account with an entitlement and never returns the password", async () => {
      const group = await http().post("/api/v1/groups").send({ applicationId: appId, value: "ERP Users", privileged: false });
      expect(group.body.type).toBe("group");
      groupId = group.body.id;
      const priv = await http().post("/api/v1/entitlements").send({ applicationId: appId, type: "role", value: "ERP_ADMIN", privileged: true, sensitivity: "critical" });
      expect(priv.status).toBe(201);

      const identity = (await http().get("/api/v1/identities?employeeId=E1007")).body.items[0];
      const acct = await http()
        .post("/api/v1/accounts")
        .send({ applicationId: appId, identityId: identity.id, nativeId: "e1007", password: "S3cret!", attributes: { costCenter: "CC1" }, entitlementIds: [groupId] });
      expect(acct.status).toBe(201);
      expect(acct.body).not.toHaveProperty("passwordHash");
      expect(acct.body.entitlements).toHaveLength(1);
      const stored = await db.account.findUnique({ where: { id: acct.body.id }, select: { passwordHash: true } });
      expect(stored?.passwordHash).toMatch(/^scrypt\$/);

      expect((await http().post("/api/v1/accounts").send({ applicationId: appId, nativeId: "e1007", attributes: { costCenter: "x" } })).status).toBe(409);

      // enable/disable, grant/revoke, merge attributes
      expect((await http().post(`/api/v1/accounts/${acct.body.id}/disable`)).body.status).toBe("disabled");
      expect((await http().post(`/api/v1/accounts/${acct.body.id}/enable`)).body.status).toBe("enabled");
      expect((await http().post(`/api/v1/accounts/${acct.body.id}/entitlements`).send({ entitlementIds: [priv.body.id] })).body.granted).toBe(1);
      const adGroup = (await http().get("/api/v1/groups?q=Domain Admins")).body.items[0];
      expect((await http().post(`/api/v1/accounts/${acct.body.id}/entitlements`).send({ entitlementIds: [adGroup.id] })).status).toBe(400);
      expect((await http().delete(`/api/v1/accounts/${acct.body.id}/entitlements/${groupId}`)).status).toBe(204);
      expect((await http().delete(`/api/v1/accounts/${acct.body.id}/entitlements/${groupId}`)).status).toBe(404);
      const merged = await http().patch(`/api/v1/accounts/${acct.body.id}`).send({ attributes: { level: 3 } });
      expect(merged.body.attributes).toEqual({ costCenter: "CC1", level: 3 });

      expect((await http().delete(`/api/v1/accounts/${acct.body.id}`)).status).toBe(204);
    });

    it("finds orphaned accounts and an entitlement's members", async () => {
      const orphans = await http().get("/api/v1/accounts?identityId=null");
      expect(orphans.body.items.map((a: any) => a.nativeId).sort()).toEqual(["old-contractor", "svc-backup"]);
      const da = (await http().get("/api/v1/entitlements?privileged=true&sensitivity=critical&q=Domain")).body.items[0];
      const members = await http().get(`/api/v1/accounts?entitlementId=${da.id}`);
      expect(members.body.items.map((a: any) => a.nativeId)).toContain("svc-backup");
    });

    it("keeps /groups to group entitlements", async () => {
      const groups = await http().get("/api/v1/groups?limit=500");
      expect(groups.body.items.every((g: any) => g.type === "group")).toBe(true);
      const role = (await http().get("/api/v1/entitlements?type=role&limit=1")).body.items[0];
      expect((await http().get(`/api/v1/groups/${role.id}`)).status).toBe(404);
    });

    it("records changes in the audit log", async () => {
      const count = await db.auditLog.count({ where: { targetType: "account", action: { in: ["provision", "deprovision", "grant", "revoke"] } } });
      expect(count).toBeGreaterThanOrEqual(4);
    });
  });
});
