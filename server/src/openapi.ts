// OpenAPI 3.1 description of the REST API, built from the same zod schemas and list specs
// the routes use, plus Swagger UI at /api/docs.
import { createRequire } from "node:module";
import { dirname } from "node:path";
import express, { Router } from "express";
import { z } from "zod";
import { SCOPES, authSchemes } from "./auth.js";
import type { Config } from "./config.js";
import type { ListSpec } from "./http/list.js";
import { LIFECYCLE_INPUTS } from "./lifecycle.js";
import { accountsCreate, accountsList, accountsUpdate, grantBody } from "./routes/accounts.js";
import { applicationsCreate, applicationsList, applicationsUpdate } from "./routes/applications.js";
import { auditList } from "./routes/audit.js";
import { clientCreate, clientUpdate, tokenCreate } from "./routes/credentials.js";
import { entitlementsCreate, entitlementsList, entitlementsUpdate } from "./routes/entitlements.js";
import { IDENTITY_LIST, identityCreate, identityUpdate } from "./routes/identities.js";
import { EVENTS } from "./routes/lifecycle.js";
import { rulesCreate, rulesList, rulesUpdate } from "./routes/rules.js";

type Json = Record<string, any>;

/** JSON Schema for a request body. Dates are coerced in zod, which JSON Schema shows as "anything". */
function schema(s: z.ZodType): Json {
  const out = z.toJSONSchema(s, { io: "input", unrepresentable: "any" }) as Json;
  delete out.$schema;
  for (const [key, prop] of Object.entries<Json>(out.properties ?? {})) {
    if (!/Date$/.test(key)) continue;
    const date = { type: "string", format: "date" };
    out.properties[key] = prop.anyOf ? { anyOf: prop.anyOf.map((p: Json) => (Object.keys(p).length ? p : date)) } : date;
  }
  return out;
}

const json = (s: Json) => ({ "application/json": { schema: s } });
const body = (s: z.ZodType) => ({ required: true, content: json(schema(s)) });
const ok = (description = "OK") => ({ description, content: json({ type: "object" }) });
const problem = (description: string) => ({ description, content: { "application/problem+json": { schema: { $ref: "#/components/schemas/Problem" } } } });
const errors = { 400: problem("Validation failed"), 401: problem("Authentication required"), 403: problem("Insufficient scope"), 404: problem("Not found") };
const idParam = (name = "id", description = "Identra ID (UUID)") => ({ name, in: "path", required: true, schema: { type: "string" }, description });

function listParams(spec: ListSpec) {
  const params: Json[] = [
    { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 500, default: 50 } },
    { name: "offset", in: "query", schema: { type: "integer", minimum: 0, default: 0 } },
    { name: "sort", in: "query", schema: { type: "string" }, description: `Comma-separated fields, "-" for descending: ${spec.sort.join(", ")}` },
  ];
  if (spec.search.length) params.push({ name: "q", in: "query", schema: { type: "string" }, description: `Case-insensitive search in ${spec.search.join(", ")}` });
  for (const [name, kind] of Object.entries(spec.filters)) {
    const s = Array.isArray(kind) ? { type: "string", enum: kind } : kind === "boolean" ? { type: "boolean" } : { type: "string" };
    params.push({ name, in: "query", schema: s, ...(kind === "uuid" && { description: 'UUID, or "null" for none' }) });
  }
  return params;
}

/** list + create on /base, get + patch + delete on /base/{id}. */
function crud(base: string, tag: string, what: string, list: ListSpec, create: z.ZodType, update: z.ZodType, extra: Json[] = []) {
  return {
    [base]: {
      get: { tags: [tag], summary: `List ${what}`, parameters: [...listParams(list), ...extra], responses: { 200: ok("A page of results: { items, total, limit, offset }"), 400: errors[400], 401: errors[401] } },
      post: { tags: [tag], summary: `Create`, requestBody: body(create), responses: { 201: ok("Created"), 409: problem("Duplicate"), ...errors } },
    },
    [`${base}/{id}`]: {
      parameters: [idParam()],
      get: { tags: [tag], summary: "Get one", responses: { 200: ok(), ...errors } },
      patch: { tags: [tag], summary: "Update", requestBody: body(update), responses: { 200: ok(), 409: problem("Duplicate"), ...errors } },
      delete: { tags: [tag], summary: "Delete", responses: { 204: { description: "Deleted" }, ...errors } },
    },
  };
}

const post = (tag: string, summary: string, req?: z.ZodType, extra: Json = {}) => ({ post: { tags: [tag], summary, ...(req && { requestBody: body(req) }), responses: { 200: ok(), ...errors }, ...extra } });
const scim = (path: string, summary: string, methods: string[]) =>
  Object.fromEntries(
    methods.map((m) => [
      m,
      {
        tags: ["SCIM 2.0"],
        summary: `${summary}: ${m.toUpperCase()}`,
        parameters: [idParam("appKey", "Application key, for example ad")],
        ...(m !== "get" && m !== "delete" && { requestBody: { content: { "application/scim+json": { schema: { type: "object" } } } } }),
        responses: { 200: { description: "SCIM resource or ListResponse", content: { "application/scim+json": { schema: { type: "object" } } } } },
      },
    ]),
  );

export function openApiSpec(config: Config, version: string) {
  const enabled = config.AUTH_METHODS;
  const security = [
    enabled.includes("basic") && { basicAuth: [] },
    enabled.includes("token") && { bearerAuth: [] },
    enabled.includes("oauth2") && { oauth2: [...SCOPES] },
    !enabled.includes("none") && { cookieAuth: [] },
  ].filter(Boolean);

  return {
    openapi: "3.1.0",
    info: {
      title: "Identra API",
      version,
      description:
        "Identity integration and simulation platform for IAM and IGA testing. REST resources live under /api/v1; each application also has a SCIM 2.0 service at /scim/v2/{appKey}. " +
        "Errors use RFC 9457 problem details. GET needs the read scope, other methods need write; credentials and data reset need admin." +
        (enabled.includes("none") ? " This server runs without authentication." : ""),
    },
    servers: [{ url: "/" }],
    security,
    tags: ["Identities", "Applications", "Accounts", "Entitlements", "Lifecycle", "Audit", "System", "Credentials", "SCIM 2.0"].map((name) => ({ name })),
    paths: {
      ...crud("/api/v1/identities", "Identities", "identities", IDENTITY_LIST, identityCreate, identityUpdate),
      "/api/v1/identities/bulk": post("Identities", "Create or update up to 1000 identities by employeeId", z.object({ identities: z.array(identityUpdate) })),
      ...crud("/api/v1/applications", "Applications", "applications", applicationsList, applicationsCreate, applicationsUpdate),
      "/api/v1/applications/{id}/schema": {
        parameters: [idParam("id", "Application ID or key")],
        get: { tags: ["Applications"], summary: "Get the account and entitlement schemas", responses: { 200: ok(), ...errors } },
        put: { tags: ["Applications"], summary: "Replace the schemas", requestBody: body(applicationsUpdate), responses: { 200: ok(), ...errors } },
      },
      ...crud("/api/v1/accounts", "Accounts", "accounts", accountsList, accountsCreate, accountsUpdate, [
        { name: "entitlementId", in: "query", schema: { type: "string" }, description: "Accounts holding this entitlement" },
        { name: "identityStatus", in: "query", schema: { type: "string", enum: ["active", "inactive", "terminated"] }, description: "Owner's status" },
      ]),
      "/api/v1/accounts/{id}/enable": { parameters: [idParam()], ...post("Accounts", "Enable the account") },
      "/api/v1/accounts/{id}/disable": { parameters: [idParam()], ...post("Accounts", "Disable the account") },
      "/api/v1/accounts/{id}/entitlements": { parameters: [idParam()], ...post("Accounts", "Grant entitlements", grantBody) },
      "/api/v1/accounts/{id}/entitlements/{entitlementId}": {
        parameters: [idParam(), idParam("entitlementId", "Entitlement ID")],
        delete: { tags: ["Accounts"], summary: "Revoke an entitlement", responses: { 204: { description: "Revoked" }, ...errors } },
      },
      ...crud("/api/v1/entitlements", "Entitlements", "entitlements of every type", entitlementsList, entitlementsCreate, entitlementsUpdate),
      ...crud("/api/v1/groups", "Entitlements", "group entitlements only", entitlementsList, entitlementsCreate, entitlementsUpdate),
      ...crud("/api/v1/birthright-rules", "Lifecycle", "birthright rules", rulesList, rulesCreate, rulesUpdate),
      ...Object.fromEntries(
        Object.entries(LIFECYCLE_INPUTS).map(([type, input]) => [
          `/api/v1/lifecycle/${type}`,
          post("Lifecycle", `Run a ${type} event`, input, {
            parameters: [{ name: "dryRun", in: "query", schema: { type: "boolean" }, description: "Run, record and roll back" }],
            responses: { 200: ok("Dry run: the event that would happen"), 201: ok("The recorded event with its steps"), 422: ok("The event failed and changed nothing"), ...errors },
          }),
        ]),
      ),
      "/api/v1/lifecycle/events": { get: { tags: ["Lifecycle"], summary: "List lifecycle events", parameters: listParams(EVENTS), responses: { 200: ok(), 401: errors[401] } } },
      "/api/v1/lifecycle/events/{id}": { parameters: [idParam()], get: { tags: ["Lifecycle"], summary: "Get an event with its steps", responses: { 200: ok(), ...errors } } },
      "/api/v1/audit": { get: { tags: ["Audit"], summary: "List audit entries", parameters: listParams(auditList), responses: { 200: ok(), 401: errors[401] } } },
      "/api/v1/stats": { get: { tags: ["System"], summary: "Dashboard figures and governance findings", responses: { 200: ok(), 401: errors[401] } } },
      "/api/v1/system": { get: { tags: ["System"], summary: "Instance details and SCIM endpoints", responses: { 200: ok(), 401: errors[401] } } },
      "/api/v1/system/reset": post("System", "Replace all data with the sample data (admin scope)"),
      "/api/v1/credentials/clients": {
        get: { tags: ["Credentials"], summary: "List API clients (admin scope)", responses: { 200: ok(), ...errors } },
        post: { tags: ["Credentials"], summary: "Create an API client; the secret is returned once", requestBody: body(clientCreate), responses: { 201: ok(), ...errors } },
      },
      "/api/v1/credentials/clients/{id}": {
        parameters: [idParam()],
        patch: { tags: ["Credentials"], summary: "Rename, change scopes, enable or disable", requestBody: body(clientUpdate), responses: { 200: ok(), ...errors } },
        delete: { tags: ["Credentials"], summary: "Delete the client and its tokens", responses: { 204: { description: "Deleted" }, ...errors } },
      },
      "/api/v1/credentials/clients/{id}/secret": { parameters: [idParam()], ...post("Credentials", "Issue a new secret; tokens from the old one stop working") },
      "/api/v1/credentials/tokens": {
        get: { tags: ["Credentials"], summary: "List API tokens (admin scope)", responses: { 200: ok(), ...errors } },
        post: { tags: ["Credentials"], summary: "Create an API token; the value is returned once", requestBody: body(tokenCreate), responses: { 201: ok(), ...errors } },
      },
      "/api/v1/credentials/tokens/{id}": { parameters: [idParam()], delete: { tags: ["Credentials"], summary: "Revoke a token", responses: { 204: { description: "Revoked" }, ...errors } } },
      "/oauth/token": {
        post: {
          tags: ["Credentials"],
          summary: "OAuth 2.0 token endpoint (client credentials grant)",
          security: [],
          requestBody: {
            content: {
              "application/x-www-form-urlencoded": {
                schema: { type: "object", required: ["grant_type"], properties: { grant_type: { const: "client_credentials" }, client_id: { type: "string" }, client_secret: { type: "string" }, scope: { type: "string" } } },
              },
            },
          },
          responses: { 200: ok("{ access_token, token_type, expires_in, scope }"), 400: ok("RFC 6749 error"), 401: ok("invalid_client") },
        },
      },
      "/scim/v2/{appKey}/Users": scim("/Users", "SCIM Users (accounts)", ["get", "post"]),
      "/scim/v2/{appKey}/Users/{id}": { ...scim("/Users/{id}", "SCIM User", ["get", "put", "patch", "delete"]), parameters: [idParam()] },
      "/scim/v2/{appKey}/Groups": scim("/Groups", "SCIM Groups (group entitlements)", ["get", "post"]),
      "/scim/v2/{appKey}/Groups/{id}": { ...scim("/Groups/{id}", "SCIM Group", ["get", "put", "patch", "delete"]), parameters: [idParam()] },
      "/scim/v2/{appKey}/ServiceProviderConfig": scim("", "SCIM service provider configuration", ["get"]),
      "/scim/v2/{appKey}/Schemas": scim("", "SCIM schemas, including the application's account attributes", ["get"]),
      "/scim/v2/{appKey}/ResourceTypes": scim("", "SCIM resource types", ["get"]),
    },
    components: {
      schemas: {
        Problem: {
          type: "object",
          properties: { type: { type: "string" }, title: { type: "string" }, status: { type: "integer" }, detail: { type: "string" }, instance: { type: "string" }, errors: { type: "array", items: { type: "object", properties: { path: { type: "string" }, message: { type: "string" } } } } },
        },
      },
      securitySchemes: {
        basicAuth: { type: "http", scheme: "basic", description: "API client ID and secret" },
        bearerAuth: { type: "http", scheme: "bearer", description: "Static API token, or an OAuth 2.0 access token" },
        oauth2: { type: "oauth2", flows: { clientCredentials: { tokenUrl: "/oauth/token", scopes: { read: "Read data", write: "Change data", admin: "Manage credentials and reset data" } } } },
        cookieAuth: { type: "apiKey", in: "cookie", name: "identra_session", description: "Admin UI session" },
      },
    },
    "x-identra-auth-methods": authSchemes(config).map((s: any) => s.type),
  };
}

const swaggerAssets = dirname(createRequire(import.meta.url).resolve("swagger-ui-dist/package.json"));

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Identra API reference</title>
<link rel="stylesheet" href="/api/docs/assets/swagger-ui.css" />
</head>
<body>
<div id="swagger"></div>
<script src="/api/docs/assets/swagger-ui-bundle.js"></script>
<script src="/api/docs/init.js"></script>
</body>
</html>`;

// An external file, because the Content-Security-Policy blocks inline scripts.
const INIT = `window.ui = SwaggerUIBundle({ url: "/api/docs/openapi.json", dom_id: "#swagger", deepLinking: true, tryItOutEnabled: false });`;

/** Public: the spec documents the API surface, not data. */
export function docsRouter(config: Config, version: string) {
  const r = Router();
  const spec = openApiSpec(config, version);
  r.get("/openapi.json", (_req, res) => res.json(spec));
  r.get("/init.js", (_req, res) => res.type("text/javascript").send(INIT));
  r.use("/assets", express.static(swaggerAssets, { index: false, maxAge: "1d" }));
  r.get("/", (_req, res) => res.type("html").send(PAGE));
  return r;
}
