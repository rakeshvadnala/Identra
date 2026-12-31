import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seed } from "../src/seed.js";
import { TEST_DB, testApp } from "./helpers.js";

const actions = (event: any) => event.steps.map((s: any) => s.action);
const messages = (event: any) => event.steps.map((s: any) => s.message).join("\n");

describe.skipIf(!TEST_DB)("lifecycle simulation", () => {
  const { db, http } = testApp();
  beforeAll(() => seed(db));
  afterAll(() => db.$disconnect());

  const joiner = { employeeId: "J1", firstName: "Jane", lastName: "Doe", email: "jane.doe@identra.example", department: "Finance", title: "Accountant", location: "London" };

  it("previews a joiner without changing anything", async () => {
    const res = await http().post("/api/v1/lifecycle/joiner?dryRun=true").send({ ...joiner, employeeId: "J0", email: "j0@identra.example" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ type: "joiner", status: "success", dryRun: true, identityId: null });
    expect(actions(res.body)).toContain("account.create");
    expect(await db.identity.findUnique({ where: { employeeId: "J0" } })).toBeNull();
  });

  it("joiner: creates the identity, birthright accounts and access", async () => {
    const res = await http().post("/api/v1/lifecycle/joiner").send(joiner);
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("success");
    expect(actions(res.body)[0]).toBe("identity.create");
    expect(messages(res.body)).toMatch(/Created jane.doe in Corporate Directory/);
    expect(messages(res.body)).toMatch(/Granted Finance Users/);
    expect(messages(res.body)).toMatch(/Granted Payroll Viewer/);
    const ad = await db.account.findFirst({ where: { nativeId: "jane.doe", application: { key: "ad" } } });
    expect(ad?.attributes).toMatchObject({ department: "Finance", title: "Accountant", givenName: "Jane" });
  });

  it("mover: swaps birthright access and updates account attributes", async () => {
    const res = await http().post("/api/v1/lifecycle/mover").send({ employeeId: "J1", changes: { department: "Engineering", title: "Software Engineer" } });
    expect(res.status).toBe(201);
    const text = messages(res.body);
    expect(text).toMatch(/Updated department, title on jane.doe/);
    expect(text).toMatch(/Granted Engineering to jane.doe/);
    expect(text).toMatch(/Revoked Finance Users from jane.doe: no birthright rule/);
    expect(text).toMatch(/Revoked Payroll Viewer/);
    expect(text).toMatch(/Created jane.doe in Source Control/);
    const step = res.body.steps.find((s: any) => s.action === "identity.update");
    expect(step.detail.department).toEqual({ from: "Finance", to: "Engineering" });
  });

  it("leaver: removes privileged access first, then disables, deletes or skips by application", async () => {
    const it = await http().post("/api/v1/lifecycle/leaver").send({ employeeId: "E1021" });
    expect(it.status).toBe(201);
    const text = messages(it.body);
    expect(text).toMatch(/Revoked privileged Domain Admins/);
    expect(text).toMatch(/Revoked privileged IT Admins/);
    expect(text).toMatch(/Disabled .* in Corporate Directory/);
    expect(it.body.after.status).toBe("terminated");

    const finance = await http().post("/api/v1/lifecycle/leaver").send({ employeeId: "E1007" });
    expect(actions(finance.body)).toContain("account.delete");

    const sales = await http().post("/api/v1/lifecycle/leaver").send({ employeeId: "E1012" });
    const skip = sales.body.steps.find((s: any) => s.action === "application.skip");
    expect(skip).toMatchObject({ result: "skipped" });
    expect(skip.message).toMatch(/external provisioning/);
  });

  it("rehire: reactivates the identity and re-enables its accounts", async () => {
    const res = await http().post("/api/v1/lifecycle/rehire").send({ employeeId: "E1021", hireDate: "2027-02-01" });
    expect(res.status).toBe(201);
    expect(actions(res.body)).toContain("account.enable");
    expect(res.body.after).toMatchObject({ status: "active", terminationDate: null });
    // privileged access is not restored by a rehire
    expect(messages(res.body)).not.toMatch(/Domain Admins/);
  });

  it("records rule violations as failed events and changes nothing", async () => {
    const rehireActive = await http().post("/api/v1/lifecycle/rehire").send({ employeeId: "E1001" });
    expect(rehireActive.status).toBe(422);
    expect(rehireActive.body).toMatchObject({ status: "failed" });
    expect(rehireActive.body.error).toMatch(/only terminated identities/);

    const before = await db.identity.count();
    const dup = await http().post("/api/v1/lifecycle/joiner").send({ ...joiner, employeeId: "E1000", email: "dup@identra.example" });
    expect(dup.status).toBe(422);
    expect(actions(dup.body).at(-1)).toBe("error");
    expect(await db.identity.count()).toBe(before);

    // a database constraint failure is reported in plain words, never as a raw database error
    const dupEmail = await http().post("/api/v1/lifecycle/joiner").send({ ...joiner, employeeId: "J9", email: "jane.doe@identra.example" });
    expect(dupEmail.status).toBe(422);
    expect(dupEmail.body.error).toBe("A record with the same unique value already exists");

    expect((await http().post("/api/v1/lifecycle/mover").send({ employeeId: "nobody", changes: { title: "x" } })).status).toBe(404);
    expect((await http().post("/api/v1/lifecycle/mover").send({ employeeId: "E1001", changes: {} })).status).toBe(400);
  });

  it("lists event history and audit entries", async () => {
    const leavers = await http().get("/api/v1/lifecycle/events?type=leaver");
    expect(leavers.body.total).toBe(3);
    const failed = await http().get("/api/v1/lifecycle/events?status=failed");
    expect(failed.body.total).toBe(3);
    const one = await http().get(`/api/v1/lifecycle/events/${leavers.body.items[0].id}`);
    expect(one.body.steps.map((s: any) => s.seq)).toEqual(one.body.steps.map((_: unknown, i: number) => i + 1));

    const audit = await http().get("/api/v1/audit?source=lifecycle");
    expect(audit.status).toBe(200);
    expect(audit.body.total).toBe(6); // joiner, mover, 3 leavers, rehire; dry runs and failures are not audited
    expect(typeof audit.body.items[0].id).toBe("string");
  });

  it("manages birthright rules", async () => {
    const git = (await http().get("/api/v1/applications/git")).body;
    const maintainers = (await http().get(`/api/v1/groups?applicationId=${git.id}&value=maintainers`)).body.items[0];
    const rule = await http().post("/api/v1/birthright-rules").send({ applicationId: git.id, name: "QA maintainers", criteria: { title: "QA Engineer" }, entitlementIds: [maintainers.id] });
    expect(rule.status).toBe(201);
    expect(rule.body.entitlements[0].value).toBe("maintainers");
    expect((await http().post("/api/v1/birthright-rules").send({ applicationId: git.id, name: "bad", criteria: { salary: "1" }, entitlementIds: [maintainers.id] })).status).toBe(400);
    const adGroup = (await http().get("/api/v1/groups?q=All Employees")).body.items[0];
    expect((await http().post("/api/v1/birthright-rules").send({ applicationId: git.id, name: "x", entitlementIds: [adGroup.id] })).status).toBe(400);
    expect((await http().patch(`/api/v1/birthright-rules/${rule.body.id}`).send({ enabled: false })).body.enabled).toBe(false);
    expect((await http().delete(`/api/v1/birthright-rules/${rule.body.id}`)).status).toBe(204);
  });
});
