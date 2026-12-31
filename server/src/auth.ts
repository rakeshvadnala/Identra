// API authentication: HTTP Basic (client id + secret), static bearer tokens, OAuth2 client
// credentials, and the admin UI session cookie. Secrets and tokens are random, so they are
// stored as SHA-256 hashes and checked without a slow password hash on every request.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import express, { type Request, type RequestHandler, type Response, Router } from "express";
import { z } from "zod";
import type { Config } from "./config.js";
import type { Db } from "./db.js";
import { HttpError } from "./http/errors.js";
import { isUuid } from "./http/list.js";

export const SCOPES = ["read", "write", "admin"] as const;
export type Scope = (typeof SCOPES)[number];
type Via = "none" | "basic" | "token" | "oauth2" | "session";

export const COOKIE = "identra_session";
const SESSION_HOURS = 8;
export const OAUTH_TTL_SECONDS = 3600;

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const newSecret = (prefix: string) => `${prefix}_${randomBytes(32).toString("base64url")}`;
const sameHash = (a: string, b: string) => timingSafeEqual(Buffer.from(sha256(a)), Buffer.from(sha256(b)));

/** admin implies write, write implies read. */
export const hasScope = (scopes: string[], need: Scope) =>
  scopes.includes("admin") || scopes.includes(need) || (need === "read" && scopes.includes("write"));

function cookie(req: Request, name: string) {
  for (const part of (req.get("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

function set(res: Response, actor: string, scopes: string[], via: Via) {
  Object.assign(res.locals, { actor, scopes, via });
}

/** SCIM authenticationSchemes for the enabled methods (RFC 7643 section 5). */
export function authSchemes(config: Config) {
  const m = config.AUTH_METHODS;
  return [
    m.includes("basic") && { type: "httpbasic", name: "HTTP Basic", description: "API client ID as the user name and client secret as the password", specUri: "https://www.rfc-editor.org/info/rfc7617", primary: m[0] === "basic" },
    m.includes("oauth2") && { type: "oauth2", name: "OAuth 2.0 client credentials", description: "Bearer access token from POST /oauth/token", specUri: "https://www.rfc-editor.org/info/rfc6749", primary: m[0] === "oauth2" },
    m.includes("token") && { type: "oauthbearertoken", name: "API token", description: "Static bearer token created by an administrator", specUri: "https://www.rfc-editor.org/info/rfc6750", primary: m[0] === "token" },
  ].filter(Boolean);
}

/** Checks a client id and secret; returns the enabled client or null. */
async function checkClient(db: Db, id: string, secret: string) {
  if (!isUuid(id)) return null;
  const client = await db.apiClient.findUnique({ where: { id }, omit: { secretHash: false } });
  if (!client || !client.enabled || !sameHash(sha256(secret), client.secretHash)) return null;
  return client;
}

function basicCredentials(header: string) {
  const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
  const i = decoded.indexOf(":");
  return i < 0 ? null : { id: decoded.slice(0, i), secret: decoded.slice(i + 1) };
}

async function findToken(db: Db, value: string) {
  const row = await db.accessToken.findUnique({ where: { tokenHash: sha256(value) }, include: { client: { select: { enabled: true } } } });
  if (!row || (row.expiresAt && row.expiresAt < new Date()) || (row.client && !row.client.enabled)) return null;
  // Record use at most once a minute, so busy aggregations don't write on every call.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await db.accessToken.update({ where: { id: row.id }, data: { lastUsedAt: new Date() } });
  }
  return row;
}

/**
 * Authenticates the request and checks the read/write scope for its method.
 * An Authorization header always wins over the session cookie.
 */
export function authenticate(db: Db, config: Config): RequestHandler {
  const methods = config.AUTH_METHODS;
  const schemes = authSchemes(config);
  const deny = (req: Request, res: Response, detail: string) => {
    // A Basic challenge makes browsers show their own login dialog, so only send it to non-browser clients.
    const challenges = [
      methods.includes("basic") && !req.get("sec-fetch-site") && 'Basic realm="Identra"',
      (methods.includes("token") || methods.includes("oauth2")) && 'Bearer realm="Identra"',
    ].filter(Boolean);
    if (challenges.length) res.set("WWW-Authenticate", challenges.join(", "));
    return new HttpError(401, "Authentication required", detail);
  };

  return async (req, res, next) => {
    res.locals.authSchemes = schemes;
    if (methods.includes("none")) {
      set(res, "anonymous", [...SCOPES], "none");
      return next();
    }
    const header = req.get("authorization");
    if (header) {
      const scheme = header.split(" ")[0]!.toLowerCase();
      if (scheme === "basic") {
        if (!methods.includes("basic")) throw deny(req, res, "HTTP Basic authentication is not enabled on this server");
        const c = basicCredentials(header);
        const client = c && (await checkClient(db, c.id, c.secret));
        if (!client) throw deny(req, res, "Unknown client, wrong secret, or the client is disabled");
        set(res, `client:${client.name}`, client.scopes, "basic");
      } else if (scheme === "bearer") {
        const row = await findToken(db, header.slice(7).trim());
        const allowed = row && ((row.kind === "api" && methods.includes("token")) || (row.kind === "oauth" && methods.includes("oauth2")));
        if (!row || !allowed) throw deny(req, res, "The token is invalid, expired, revoked, or of a type this server does not accept");
        set(res, row.kind === "oauth" ? `client:${row.name}` : `token:${row.name}`, row.scopes, row.kind === "oauth" ? "oauth2" : "token");
      } else {
        throw deny(req, res, `Unsupported authorization scheme "${scheme}"`);
      }
    } else {
      const value = cookie(req, COOKIE);
      const row = value ? await findToken(db, value) : null;
      if (!row || row.kind !== "session") throw deny(req, res, "Send credentials in the Authorization header, or sign in to the admin UI");
      set(res, row.name, row.scopes, "session");
    }
    const need: Scope = req.method === "GET" || req.method === "HEAD" ? "read" : "write";
    if (!hasScope(res.locals.scopes, need)) throw new HttpError(403, "Insufficient scope", `This request needs the "${need}" scope`);
    next();
  };
}

/** Use after authenticate() for operations that need more than read/write. */
export const requireScope =
  (scope: Scope): RequestHandler =>
  (_req, res, next) => {
    if (!hasScope(res.locals.scopes ?? [], scope)) throw new HttpError(403, "Insufficient scope", `This request needs the "${scope}" scope`);
    next();
  };

/** Fixed-window limit per client IP, for sign-in and token endpoints only. */
export function rateLimit(max: number, windowMs: number): RequestHandler {
  const hits = new Map<string, { count: number; reset: number }>();
  return (req, res, next) => {
    const now = Date.now();
    const key = req.ip ?? "unknown";
    let h = hits.get(key);
    if (!h || h.reset < now) {
      if (hits.size > 10_000) hits.clear(); // shortcut: crude memory cap; use a shared store when running more than one instance
      h = { count: 0, reset: now + windowMs };
      hits.set(key, h);
    }
    if (++h.count > max) {
      res.set("Retry-After", String(Math.ceil((h.reset - now) / 1000)));
      throw new HttpError(429, "Too many attempts", "Wait a minute before trying again");
    }
    next();
  };
}

const signIn = z.object({ username: z.string().max(200), password: z.string().max(500) }).strict();

/** Admin UI sign-in: GET reports the state, POST signs in, DELETE signs out. Mounted before authenticate(). */
export function sessionRouter(db: Db, config: Config) {
  const r = Router();
  const required = !config.AUTH_METHODS.includes("none");
  const cookieOpts = { httpOnly: true, sameSite: "strict" as const, secure: config.NODE_ENV === "production", path: "/" };

  r.get("/", async (req, res) => {
    if (!required) return res.json({ authRequired: false, user: { name: "anonymous", scopes: SCOPES } });
    const value = cookie(req, COOKIE);
    const row = value ? await findToken(db, value) : null;
    res.json({ authRequired: true, user: row?.kind === "session" ? { name: row.name, scopes: row.scopes } : null });
  });

  r.post("/", rateLimit(10, 60_000), async (req, res) => {
    if (!required) throw new HttpError(400, "Sign-in is not used", "This server runs without authentication (AUTH_METHODS=none)");
    const { username, password } = signIn.parse(req.body);
    // Compare both values in full so a wrong user name takes as long as a wrong password.
    const ok = sameHash(username, config.ADMIN_USERNAME) && sameHash(password, config.ADMIN_PASSWORD!);
    if (!ok) throw new HttpError(401, "Sign-in failed", "Wrong user name or password");
    const value = newSecret("ids");
    await db.accessToken.deleteMany({ where: { kind: "session", expiresAt: { lt: new Date() } } });
    await db.accessToken.create({
      data: { kind: "session", name: config.ADMIN_USERNAME, tokenHash: sha256(value), scopes: ["admin"], expiresAt: new Date(Date.now() + SESSION_HOURS * 3600_000) },
    });
    res.cookie(COOKIE, value, { ...cookieOpts, maxAge: SESSION_HOURS * 3600_000 });
    res.json({ authRequired: true, user: { name: config.ADMIN_USERNAME, scopes: ["admin"] } });
  });

  r.delete("/", async (req, res) => {
    const value = cookie(req, COOKIE);
    if (value) await db.accessToken.deleteMany({ where: { kind: "session", tokenHash: sha256(value) } });
    res.clearCookie(COOKIE, cookieOpts).status(204).end();
  });
  return r;
}

/** RFC 6749 token endpoint, client credentials grant only. */
export function oauthRouter(db: Db, config: Config) {
  const r = Router();
  const fail = (res: Response, status: number, error: string, description: string) =>
    res.status(status).set("Cache-Control", "no-store").json({ error, error_description: description });

  r.post("/token", rateLimit(30, 60_000), express.urlencoded({ extended: false, limit: "10kb" }), async (req, res) => {
    if (!config.AUTH_METHODS.includes("oauth2")) return fail(res, 400, "unsupported_grant_type", "OAuth 2.0 is not enabled on this server");
    const body = (req.body ?? {}) as Record<string, unknown>;
    const header = req.get("authorization");
    const fromHeader = header?.toLowerCase().startsWith("basic ") ? basicCredentials(header) : null;
    // RFC 6749 section 2.3.1: the client id and secret may be form-encoded inside the Basic header.
    const id = fromHeader ? decodeURIComponent(fromHeader.id) : String(body.client_id ?? "");
    const secret = fromHeader ? decodeURIComponent(fromHeader.secret) : String(body.client_secret ?? "");
    if (body.grant_type !== "client_credentials") return fail(res, 400, "unsupported_grant_type", "Only grant_type=client_credentials is supported");
    const client = await checkClient(db, id, secret);
    if (!client) {
      if (fromHeader) res.set("WWW-Authenticate", 'Basic realm="Identra"');
      return fail(res, 401, "invalid_client", "Unknown client, wrong secret, or the client is disabled");
    }
    const asked = typeof body.scope === "string" && body.scope.trim() ? body.scope.trim().split(/\s+/) : client.scopes;
    if (asked.some((s) => !client.scopes.includes(s))) return fail(res, 400, "invalid_scope", `This client may request: ${client.scopes.join(" ")}`);

    const value = newSecret("ido");
    await db.accessToken.deleteMany({ where: { kind: "oauth", expiresAt: { lt: new Date() } } });
    await db.accessToken.create({
      data: { kind: "oauth", name: client.name, clientId: client.id, tokenHash: sha256(value), scopes: asked, expiresAt: new Date(Date.now() + OAUTH_TTL_SECONDS * 1000) },
    });
    await db.apiClient.update({ where: { id: client.id }, data: { lastUsedAt: new Date() } });
    res.set({ "Cache-Control": "no-store", Pragma: "no-cache" }).json({ access_token: value, token_type: "Bearer", expires_in: OAUTH_TTL_SECONDS, scope: asked.join(" ") });
  });
  return r;
}
