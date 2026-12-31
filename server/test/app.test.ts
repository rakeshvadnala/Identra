import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { createLogger, redactUrl } from "../src/logger.js";

const config = loadConfig({ DATABASE_URL: "postgresql://u:p@localhost/x", NODE_ENV: "test" });
const logger = createLogger("silent");

function appWithDb(up: boolean) {
  const db = { $queryRaw: (async () => (up ? [1] : Promise.reject(new Error("down")))) as never };
  return createApp({ config, db: db as never, logger });
}

describe("GET /health", () => {
  it("reports ok when the database answers", async () => {
    const res = await request(appWithDb(true)).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: "Identra", status: "ok", database: "up" });
    expect(res.body.version).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("returns 503 when the database is down", async () => {
    const res = await request(appWithDb(false)).get("/health");
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: "degraded", database: "down" });
  });

  it("sets security headers and hides the framework", async () => {
    const res = await request(appWithDb(true)).get("/health");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("error responses", () => {
  it("returns problem+json for unknown routes", async () => {
    const res = await request(appWithDb(true)).get("/nope");
    expect(res.status).toBe(404);
    expect(res.headers["content-type"]).toMatch(/application\/problem\+json/);
    expect(res.body).toMatchObject({ status: 404, title: "Not Found", instance: "/nope" });
  });

  it("returns 400 for malformed JSON", async () => {
    const res = await request(appWithDb(true))
      .post("/health")
      .set("Content-Type", "application/json")
      .send("{bad json");
    expect(res.status).toBe(400);
    expect(res.body.title).toBe("Malformed JSON body");
  });

  it("passes other client errors through instead of returning 500", async () => {
    const res = await request(appWithDb(true))
      .post("/health")
      .set("Content-Type", "application/json; charset=bogus")
      .send("{}");
    expect(res.status).toBe(415);
    expect(res.headers["content-type"]).toMatch(/application\/problem\+json/);
  });
});

describe("logger redaction", () => {
  it("redacts secret fields at the top level and one level down, and auth headers", () => {
    const lines: string[] = [];
    const log = createLogger("info", { write: (s: string) => void lines.push(s) });
    log.info({ password: "p1", client: { clientSecret: "s1" }, req: { headers: { authorization: "Basic x" } } }, "m");
    const out = lines.join("");
    expect(out).not.toMatch(/p1|s1|Basic x/);
    expect(out.match(/\[redacted\]/g)).toHaveLength(3);
  });
});

describe("redactUrl", () => {
  it("masks credential query parameters and keeps the rest", () => {
    expect(redactUrl("/x?access_token=abc&limit=5&client_secret=s")).toBe(
      "/x?access_token=[redacted]&limit=5&client_secret=[redacted]",
    );
    expect(redactUrl("/identities?department=Finance")).toBe("/identities?department=Finance");
  });
});

describe("API reference", () => {
  it("serves an OpenAPI 3.1 document and Swagger UI without credentials", async () => {
    const spec = await request(appWithDb(true)).get("/api/docs/openapi.json");
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toBe("3.1.0");
    expect(Object.keys(spec.body.paths)).toEqual(expect.arrayContaining(["/api/v1/identities", "/api/v1/lifecycle/joiner", "/oauth/token", "/scim/v2/{appKey}/Users"]));
    for (const [path, item] of Object.entries<any>(spec.body.paths)) {
      for (const [method, op] of Object.entries<any>(item)) {
        if (method !== "parameters") expect(op.responses, `${method} ${path}`).toBeTruthy();
      }
    }
    // coerced dates are documented as dates, not as "anything"
    const identity = spec.body.paths["/api/v1/identities"].post.requestBody.content["application/json"].schema;
    expect(identity.properties.hireDate.anyOf[0]).toEqual({ type: "string", format: "date" });
    expect(identity.required).toEqual(expect.arrayContaining(["employeeId", "email"]));

    const page = await request(appWithDb(true)).get("/api/docs/");
    expect(page.type).toBe("text/html");
    expect((await request(appWithDb(true)).get("/api/docs/assets/swagger-ui-bundle.js")).status).toBe(200);
  });
});
