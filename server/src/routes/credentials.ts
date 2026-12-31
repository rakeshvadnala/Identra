import { Router } from "express";
import { z } from "zod";
import { SCOPES, newSecret, requireScope, sha256 } from "../auth.js";
import { audit } from "../audit.js";
import type { Db } from "../db.js";
import { notFoundError } from "../http/errors.js";
import { isUuid } from "../http/list.js";

const scopes = z.array(z.enum(SCOPES)).min(1).transform((s) => [...new Set(s)]);
export const clientCreate = z.object({ name: z.string().trim().min(1).max(100), scopes }).strict();
export const clientUpdate = clientCreate.extend({ enabled: z.boolean() }).partial().strict();
export const tokenCreate = z.object({ name: z.string().trim().min(1).max(100), scopes, expiresInDays: z.number().int().min(1).max(3650).optional() }).strict();

const tokenView = { id: true, name: true, scopes: true, expiresAt: true, lastUsedAt: true, createdAt: true } as const;

/** API clients (Basic and OAuth2) and static API tokens. Admin scope only; secrets are shown once. */
export function credentialsRouter(db: Db) {
  const r = Router();
  r.use(requireScope("admin"));
  r.param("id", (_req, _res, next, id) => next(isUuid(id) ? undefined : notFoundError("Credential", id)));

  r.get("/clients", async (_req, res) => {
    res.json({ items: await db.apiClient.findMany({ orderBy: { createdAt: "asc" } }) });
  });

  r.post("/clients", async (req, res) => {
    const data = clientCreate.parse(req.body);
    const secret = newSecret("idc");
    const client = await db.apiClient.create({ data: { ...data, secretHash: sha256(secret) } });
    await audit(db, req, { action: "create", targetType: "api-client", targetId: client.id, after: client });
    res.status(201).json({ client, clientSecret: secret });
  });

  r.patch("/clients/:id", async (req, res) => {
    const data = clientUpdate.parse(req.body);
    const before = await db.apiClient.findUnique({ where: { id: req.params.id } });
    if (!before) throw notFoundError("API client", req.params.id);
    const client = await db.apiClient.update({ where: { id: before.id }, data });
    await audit(db, req, { action: "update", targetType: "api-client", targetId: client.id, before, after: client });
    res.json(client);
  });

  // New secret; access tokens issued with the old one stop working.
  r.post("/clients/:id/secret", async (req, res) => {
    const secret = newSecret("idc");
    const client = await db.apiClient.update({ where: { id: req.params.id }, data: { secretHash: sha256(secret) } });
    await db.accessToken.deleteMany({ where: { clientId: client.id } });
    await audit(db, req, { action: "rotate-secret", targetType: "api-client", targetId: client.id });
    res.json({ client, clientSecret: secret });
  });

  r.delete("/clients/:id", async (req, res) => {
    const before = await db.apiClient.delete({ where: { id: req.params.id } });
    await audit(db, req, { action: "delete", targetType: "api-client", targetId: before.id, before });
    res.status(204).end();
  });

  r.get("/tokens", async (_req, res) => {
    res.json({ items: await db.accessToken.findMany({ where: { kind: "api" }, select: tokenView, orderBy: { createdAt: "asc" } }) });
  });

  r.post("/tokens", async (req, res) => {
    const { expiresInDays, ...data } = tokenCreate.parse(req.body);
    const value = newSecret("idk");
    const token = await db.accessToken.create({
      data: { ...data, kind: "api", tokenHash: sha256(value), expiresAt: expiresInDays ? new Date(Date.now() + expiresInDays * 86_400_000) : null },
      select: tokenView,
    });
    await audit(db, req, { action: "create", targetType: "api-token", targetId: token.id, after: token });
    res.status(201).json({ token, value });
  });

  r.delete("/tokens/:id", async (req, res) => {
    const { count } = await db.accessToken.deleteMany({ where: { id: req.params.id, kind: "api" } });
    if (!count) throw notFoundError("API token", req.params.id);
    await audit(db, req, { action: "revoke", targetType: "api-token", targetId: req.params.id });
    res.status(204).end();
  });

  return r;
}
