import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { matches, parseFilter } from "../src/scim/filter.js";
import { applyPatch } from "../src/scim/patch.js";
import { seed } from "../src/seed.js";
import { TEST_DB, testApp } from "./helpers.js";

const USER = "urn:ietf:params:scim:schemas:core:2.0:User";
const ENTERPRISE = "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User";
const PATCH = "urn:ietf:params:scim:api:messages:2.0:PatchOp";

describe("SCIM filter and patch", () => {
  const user = { userName: "Ada", active: true, emails: [{ value: "ada@x.example", type: "work" }], name: { familyName: "Lovelace" }, meta: { lastModified: "2026-05-01T00:00:00.000Z" }, [ENTERPRISE]: { employeeNumber: "E1" } };
  const yes = (f: string) => expect(matches(parseFilter(f), user)).toBe(true);
  const no = (f: string) => expect(matches(parseFilter(f), user)).toBe(false);

  it("evaluates operators, logic, nesting and URN paths", () => {
    yes('userName eq "ada"');
    yes('emails co "@x.example"');
    yes('name.familyName sw "Love" and active eq true');
    yes('(userName eq "nobody" or emails.value ew ".example") and not (active eq false)');
    yes(`${ENTERPRISE}:employeeNumber eq "E1"`);
    yes('meta.lastModified gt "2026-01-01T00:00:00Z"');
    yes("title eq null");
    no('userName ne "ada"');
    no("title pr");
    expect(() => parseFilter("userName eq")).toThrow();
    expect(() => parseFilter('userName like "a"')).toThrow();
  });

  it("applies add, replace and remove, with and without paths", () => {
    const r: any = { active: true, members: [{ value: "a" }, { value: "b" }], name: { givenName: "A" } };
    applyPatch(r, { Operations: [{ op: "Replace", value: { active: false } }] });
    applyPatch(r, { Operations: [{ op: "add", path: "members", value: [{ value: "c" }, { value: "a" }] }] });
    applyPatch(r, { Operations: [{ op: "remove", path: 'members[value eq "b"]' }] });
    applyPatch(r, { Operations: [{ op: "remove", path: "members", value: [{ value: "c" }] }] });
    applyPatch(r, { Operations: [{ op: "replace", path: "name.familyName", value: "B" }] });
    expect(r).toEqual({ active: false, members: [{ value: "a" }], name: { givenName: "A", familyName: "B" } });
    expect(() => applyPatch(r, { Operations: [{ op: "remove" }] })).toThrow();
  });
});

describe.skipIf(!TEST_DB)("SCIM 2.0 service", () => {
  const { db, http } = testApp();
  const base = "/scim/v2/ad";
  const scim = (req: any) => req.set("Content-Type", "application/scim+json");
  beforeAll(() => seed(db));
  afterAll(() => db.$disconnect());

  it("builds resource URLs from forwarded headers only behind a trusted proxy", async () => {
    const forwarded = { "X-Forwarded-Proto": "https", "X-Forwarded-Host": "identra.example" };
    const proxied = testApp({ TRUST_PROXY: "1" });
    try {
      const res = await proxied.http().get(`${base}/Users?count=1`).set(forwarded);
      expect(res.body.Resources[0].meta.location).toMatch(/^https:\/\/identra\.example\/scim\/v2\/ad\/Users\//);
    } finally {
      await proxied.db.$disconnect();
    }
    const direct = await http().get(`${base}/Users?count=1`).set(forwarded);
    expect(direct.body.Resources[0].meta.location).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/scim\/v2\/ad\/Users\//);
  });

  it("serves discovery documents including the application's own attributes", async () => {
    const spc = await http().get(`${base}/ServiceProviderConfig`);
    expect(spc.headers["content-type"]).toMatch(/application\/scim\+json/);
    expect(spc.body.patch.supported).toBe(true);
    const types = await http().get(`${base}/ResourceTypes`);
    expect(types.body.Resources.map((t: any) => t.id)).toEqual(["User", "Group"]);
    const schemas = await http().get(`${base}/Schemas`);
    const ext = schemas.body.Resources.find((s: any) => s.name === "Account");
    expect(ext.attributes.map((a: any) => a.name)).toContain("distinguishedName");
  });

  it("lists, filters and pages users", async () => {
    const all = await http().get(`${base}/Users?count=5`);
    expect(all.body).toMatchObject({ totalResults: 27, startIndex: 1, itemsPerPage: 5 });
    const one = await http().get(`${base}/Users?filter=${encodeURIComponent('userName eq "SVC-BACKUP"')}`);
    expect(one.body.totalResults).toBe(1);
    expect(one.body.Resources[0].groups[0].display).toBe("Domain Admins");
    const enterprise = await http().get(`${base}/Users?filter=${encodeURIComponent(`${ENTERPRISE}:department eq "Sales" and active eq true`)}`);
    expect(enterprise.body.totalResults).toBe(4);
    const page2 = await http().get(`${base}/Users?startIndex=26&count=10&attributes=userName`);
    expect(page2.body.itemsPerPage).toBe(2);
    expect(Object.keys(page2.body.Resources[0]).sort()).toEqual(["id", "meta", "schemas", "userName"]);
    const bad = await http().get(`${base}/Users?filter=${encodeURIComponent("userName xx 1")}`);
    expect(bad.status).toBe(400);
    expect(bad.body).toMatchObject({ status: "400", scimType: "invalidFilter" });
  });

  let userId: string;
  it("creates a user, correlates it to an identity and rejects duplicates", async () => {
    const res = await scim(http().post(`${base}/Users`)).send({
      schemas: [USER, ENTERPRISE],
      userName: "new.joiner",
      name: { givenName: "New", familyName: "Joiner" },
      emails: [{ value: "new.joiner@identra.example", primary: true }],
      password: "Passw0rd!",
      [ENTERPRISE]: { employeeNumber: "E1002" },
    });
    expect(res.status).toBe(201);
    expect(res.headers.location).toMatch(new RegExp(`${base}/Users/${res.body.id}$`));
    expect(res.body).not.toHaveProperty("password");
    expect(res.body[ENTERPRISE].employeeNumber).toBe("E1002");
    userId = res.body.id;
    const dup = await scim(http().post(`${base}/Users`)).send({ schemas: [USER], userName: "new.joiner" });
    expect(dup.status).toBe(409);
    expect(dup.body.scimType).toBe("uniqueness");
  });

  it("patches and replaces a user", async () => {
    const off = await scim(http().patch(`${base}/Users/${userId}`)).send({ schemas: [PATCH], Operations: [{ op: "replace", path: "active", value: "False" }] });
    expect(off.body.active).toBe(false);
    const renamed = await scim(http().patch(`${base}/Users/${userId}`)).send({ schemas: [PATCH], Operations: [{ op: "replace", value: { displayName: "New J", active: true } }] });
    expect(renamed.body).toMatchObject({ displayName: "New J", active: true });
    const put = await scim(http().put(`${base}/Users/${userId}`)).send({ schemas: [USER], userName: "new.joiner2", active: true, "urn:identra:scim:schemas:extension:2.0:Account": { title: "Engineer" } });
    expect(put.body.userName).toBe("new.joiner2");
    expect(put.body["urn:identra:scim:schemas:extension:2.0:Account"]).toEqual({ title: "Engineer" });
    const badAttr = await scim(http().put(`${base}/Users/${userId}`)).send({ schemas: [USER], userName: "x", "urn:identra:scim:schemas:extension:2.0:Account": { shoeSize: "9" } });
    expect(badAttr.status).toBe(400);
  });

  it("assigns roles through the user on an application that has them", async () => {
    const crm = "/scim/v2/crm";
    const created = await scim(http().post(`${crm}/Users`)).send({ schemas: [USER], userName: "rep@identra.example", roles: [{ value: "SALES_USER" }], entitlements: [{ value: "API_ENABLED" }] });
    expect(created.status).toBe(201);
    expect(created.body.roles.map((r: any) => r.display)).toEqual(["Sales User"]);
    expect(created.body.entitlements.map((r: any) => r.display)).toEqual(["API Enabled"]);
    const unknown = await scim(http().patch(`${crm}/Users/${created.body.id}`)).send({ schemas: [PATCH], Operations: [{ op: "add", path: "roles", value: [{ value: "NOPE" }] }] });
    expect(unknown.status).toBe(400);
  });

  it("manages groups and membership with PATCH", async () => {
    const created = await scim(http().post(`${base}/Groups`)).send({ schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"], displayName: "Project X", members: [{ value: userId }] });
    expect(created.status).toBe(201);
    expect(created.body.members).toHaveLength(1);
    const gid = created.body.id;
    const svc = (await http().get(`${base}/Users?filter=${encodeURIComponent('userName eq "svc-backup"')}`)).body.Resources[0].id;
    const added = await scim(http().patch(`${base}/Groups/${gid}`)).send({ schemas: [PATCH], Operations: [{ op: "add", path: "members", value: [{ value: svc }] }] });
    expect(added.body.members).toHaveLength(2);
    const removed = await scim(http().patch(`${base}/Groups/${gid}`)).send({ schemas: [PATCH], Operations: [{ op: "remove", path: `members[value eq "${userId}"]` }] });
    expect(removed.body.members.map((m: any) => m.value)).toEqual([svc]);
    const lean = await http().get(`${base}/Groups/${gid}?excludedAttributes=members`);
    expect(lean.body).not.toHaveProperty("members");
    const foreign = await scim(http().patch(`${base}/Groups/${gid}`)).send({ schemas: [PATCH], Operations: [{ op: "add", path: "members", value: [{ value: "00000000-0000-0000-0000-000000000000" }] }] });
    expect(foreign.status).toBe(400);
    expect((await http().delete(`${base}/Groups/${gid}`)).status).toBe(204);
  });

  it("deletes users and returns SCIM errors for unknown things", async () => {
    expect((await http().delete(`${base}/Users/${userId}`)).status).toBe(204);
    const gone = await http().get(`${base}/Users/${userId}`);
    expect(gone.status).toBe(404);
    expect(gone.body.schemas).toEqual(["urn:ietf:params:scim:api:messages:2.0:Error"]);
    expect((await http().get("/scim/v2/no-such-app/Users")).status).toBe(404);
    expect((await http().get(`${base}/Nope`)).status).toBe(404);
  });
});
