import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256 } from "../src/auth.js";
import { seed } from "../src/seed.js";
import { TEST_DB, testApp } from "./helpers.js";

const PW = "correct-horse-battery";
const basic = (id: string, secret: string) => `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`;

describe.skipIf(!TEST_DB)("authentication", () => {
  const { db, http } = testApp({ AUTH_METHODS: "basic,token,oauth2", ADMIN_PASSWORD: PW });
  let cookie = "";
  let client: { id: string; secret: string };
  let readToken = "";

  beforeAll(async () => {
    await db.accessToken.deleteMany();
    await db.apiClient.deleteMany();
    await seed(db);
  });
  afterAll(() => db.$disconnect());

  it("rejects requests without credentials, with challenges for each method", async () => {
    const res = await http().get("/api/v1/identities");
    expect(res.status).toBe(401);
    expect(res.type).toBe("application/problem+json");
    expect(res.headers["www-authenticate"]).toBe('Basic realm="Identra", Bearer realm="Identra"');
    // browsers would show a login dialog for a Basic challenge
    const fromBrowser = await http().get("/api/v1/identities").set("Sec-Fetch-Site", "same-origin");
    expect(fromBrowser.headers["www-authenticate"]).toBe('Bearer realm="Identra"');

    const scim = await http().get("/scim/v2/ad/Users");
    expect(scim.status).toBe(401);
    expect(scim.body.schemas).toEqual(["urn:ietf:params:scim:api:messages:2.0:Error"]);
    expect((await http().get("/health")).status).toBe(200);
  });

  it("signs the admin in with a session cookie", async () => {
    expect((await http().get("/api/v1/session")).body).toEqual({ authRequired: true, user: null });
    expect((await http().post("/api/v1/session").send({ username: "admin", password: "wrong-password!" })).status).toBe(401);
    const res = await http().post("/api/v1/session").send({ username: "admin", password: PW });
    expect(res.status).toBe(200);
    const set = res.headers["set-cookie"]![0]!;
    expect(set).toMatch(/HttpOnly/);
    expect(set).toMatch(/SameSite=Strict/);
    cookie = set.split(";")[0]!;
    expect((await http().get("/api/v1/session").set("Cookie", cookie)).body.user).toEqual({ name: "admin", scopes: ["admin"] });
    expect((await http().get("/api/v1/identities").set("Cookie", cookie)).status).toBe(200);
  });

  it("lets the admin create clients and tokens, showing secrets once", async () => {
    const c = await http().post("/api/v1/credentials/clients").set("Cookie", cookie).send({ name: "sailpoint", scopes: ["read", "write"] });
    expect(c.status).toBe(201);
    expect(c.body.clientSecret).toMatch(/^idc_/);
    expect(c.body.client.secretHash).toBeUndefined();
    client = { id: c.body.client.id, secret: c.body.clientSecret };

    const t = await http().post("/api/v1/credentials/tokens").set("Cookie", cookie).send({ name: "reports", scopes: ["read"] });
    expect(t.status).toBe(201);
    readToken = t.body.value;
    expect(JSON.stringify((await http().get("/api/v1/credentials/tokens").set("Cookie", cookie)).body)).not.toContain(readToken);
    const audit = await http().get("/api/v1/audit?targetType=api-client").set("Cookie", cookie);
    expect(audit.body.items[0]).toMatchObject({ actor: "admin", source: "ui" });
    expect(JSON.stringify(audit.body)).not.toMatch(/secretHash|idc_/);
  });

  it("accepts HTTP Basic with a client id and secret", async () => {
    const res = await http().post("/api/v1/identities").set("Authorization", basic(client.id, client.secret)).send({ employeeId: "B1", firstName: "Basic", lastName: "User", email: "basic@identra.example" });
    expect(res.status).toBe(201);
    const audit = await http().get("/api/v1/audit?targetType=identity").set("Cookie", cookie);
    expect(audit.body.items[0]).toMatchObject({ actor: "client:sailpoint", source: "rest" });
    expect((await http().get("/api/v1/identities").set("Authorization", basic(client.id, "idc_wrong"))).status).toBe(401);
  });

  it("issues OAuth2 client credentials tokens", async () => {
    const res = await http().post("/oauth/token").set("Authorization", basic(client.id, client.secret)).type("form").send({ grant_type: "client_credentials" });
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "read write" });
    const bearer = `Bearer ${res.body.access_token}`;
    expect((await http().get("/scim/v2/ad/Users?count=1").set("Authorization", bearer)).status).toBe(200);

    const spc = await http().get("/scim/v2/ad/ServiceProviderConfig").set("Authorization", bearer);
    expect(spc.body.authenticationSchemes.map((s: any) => s.type)).toEqual(["httpbasic", "oauth2", "oauthbearertoken"]);

    const inBody = await http().post("/oauth/token").send({ grant_type: "client_credentials", client_id: client.id, client_secret: client.secret, scope: "read" });
    expect(inBody.body.scope).toBe("read");
    const errors = await Promise.all([
      http().post("/oauth/token").type("form").send({ grant_type: "password", client_id: client.id, client_secret: client.secret }),
      http().post("/oauth/token").type("form").send({ grant_type: "client_credentials", client_id: client.id, client_secret: "nope" }),
      http().post("/oauth/token").type("form").send({ grant_type: "client_credentials", client_id: client.id, client_secret: client.secret, scope: "admin" }),
    ]);
    expect(errors.map((e) => [e.status, e.body.error])).toEqual([
      [400, "unsupported_grant_type"],
      [401, "invalid_client"],
      [400, "invalid_scope"],
    ]);
  });

  it("enforces scopes", async () => {
    const read = `Bearer ${readToken}`;
    expect((await http().get("/api/v1/identities").set("Authorization", read)).status).toBe(200);
    const write = await http().post("/api/v1/identities").set("Authorization", read).send({});
    expect(write.status).toBe(403);
    expect(write.body.detail).toMatch(/"write" scope/);
    const scim = await http().post("/scim/v2/ad/Users").set("Authorization", read).send({ userName: "x" });
    expect(scim.status).toBe(403);
    expect(scim.body.schemas).toEqual(["urn:ietf:params:scim:api:messages:2.0:Error"]);
    // write is not admin
    expect((await http().get("/api/v1/credentials/clients").set("Authorization", basic(client.id, client.secret))).status).toBe(403);
    expect((await http().post("/api/v1/system/reset").set("Authorization", basic(client.id, client.secret))).status).toBe(403);
  });

  it("prefers the Authorization header over the session cookie", async () => {
    const res = await http().get("/api/v1/identities").set("Cookie", cookie).set("Authorization", "Bearer idk_not-a-token");
    expect(res.status).toBe(401);
  });

  it("rejects expired and revoked tokens and disabled clients", async () => {
    await db.accessToken.create({ data: { kind: "api", name: "old", tokenHash: sha256("idk_expired"), scopes: ["read"], expiresAt: new Date(Date.now() - 1000) } });
    expect((await http().get("/api/v1/identities").set("Authorization", "Bearer idk_expired")).status).toBe(401);

    const tokens = await http().get("/api/v1/credentials/tokens").set("Cookie", cookie);
    const reports = tokens.body.items.find((t: any) => t.name === "reports");
    expect(reports.lastUsedAt).not.toBeNull();
    expect((await http().delete(`/api/v1/credentials/tokens/${reports.id}`).set("Cookie", cookie)).status).toBe(204);
    expect((await http().get("/api/v1/identities").set("Authorization", `Bearer ${readToken}`)).status).toBe(401);

    const oauth = await http().post("/oauth/token").send({ grant_type: "client_credentials", client_id: client.id, client_secret: client.secret });
    await http().patch(`/api/v1/credentials/clients/${client.id}`).set("Cookie", cookie).send({ enabled: false });
    expect((await http().get("/api/v1/identities").set("Authorization", `Bearer ${oauth.body.access_token}`)).status).toBe(401);
    expect((await http().get("/api/v1/identities").set("Authorization", basic(client.id, client.secret))).status).toBe(401);
    await http().patch(`/api/v1/credentials/clients/${client.id}`).set("Cookie", cookie).send({ enabled: true });
  });

  it("rotates a client secret and drops its access tokens", async () => {
    const oauth = await http().post("/oauth/token").send({ grant_type: "client_credentials", client_id: client.id, client_secret: client.secret });
    const rotated = await http().post(`/api/v1/credentials/clients/${client.id}/secret`).set("Cookie", cookie);
    expect(rotated.body.clientSecret).not.toBe(client.secret);
    expect((await http().get("/api/v1/identities").set("Authorization", `Bearer ${oauth.body.access_token}`)).status).toBe(401);
    expect((await http().get("/api/v1/identities").set("Authorization", basic(client.id, client.secret))).status).toBe(401);
    client.secret = rotated.body.clientSecret;
    expect((await http().get("/api/v1/identities").set("Authorization", basic(client.id, client.secret))).status).toBe(200);
  });

  it("keeps credentials when the data is reset", async () => {
    expect((await http().post("/api/v1/system/reset").set("Cookie", cookie)).status).toBe(200);
    expect((await http().get("/api/v1/credentials/clients").set("Cookie", cookie)).body.items).toHaveLength(1);
    expect((await http().get("/api/v1/identities").set("Authorization", basic(client.id, client.secret))).status).toBe(200);
  });

  it("signs out", async () => {
    expect((await http().delete("/api/v1/session").set("Cookie", cookie)).status).toBe(204);
    expect((await http().get("/api/v1/identities").set("Cookie", cookie)).status).toBe(401);
  });

  it("only accepts the methods listed in AUTH_METHODS", async () => {
    const only = testApp({ AUTH_METHODS: "basic", ADMIN_PASSWORD: PW });
    const t = await only.db.accessToken.create({ data: { kind: "api", name: "x", tokenHash: sha256("idk_valid"), scopes: ["read"] }, select: { id: true } });
    expect((await only.http().get("/api/v1/identities").set("Authorization", "Bearer idk_valid")).status).toBe(401);
    expect((await only.http().get("/api/v1/identities").set("Authorization", basic(client.id, client.secret))).status).toBe(200);
    expect((await only.http().post("/oauth/token").send({ grant_type: "client_credentials", client_id: client.id, client_secret: client.secret })).body.error).toBe("unsupported_grant_type");
    await only.db.accessToken.delete({ where: { id: t.id } });
    await only.db.$disconnect();
  });

  it("limits sign-in attempts", async () => {
    const fresh = testApp({ AUTH_METHODS: "basic", ADMIN_PASSWORD: PW });
    const tries = [];
    for (let i = 0; i < 11; i++) tries.push((await fresh.http().post("/api/v1/session").send({ username: "admin", password: "nope-nope-nope" })).status);
    expect(tries.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(tries[10]).toBe(429);
    await fresh.db.$disconnect();
  });
});
