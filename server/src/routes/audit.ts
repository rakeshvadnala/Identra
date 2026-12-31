import { Router } from "express";
import type { Db } from "../db.js";
import { parseList } from "../http/list.js";

const LIST = {
  filters: { targetType: "string", targetId: "string", action: "string", source: ["rest", "scim", "ui", "lifecycle", "system"], actor: "string", success: "boolean" },
  sort: ["at", "action", "targetType"],
  search: ["message", "actor"],
} as const;

export function auditRouter(db: Db) {
  const r = Router();
  r.get("/", async (req, res) => {
    const { where, orderBy, skip, take, limit, offset } = parseList({ sort: "-at", ...req.query }, LIST);
    const [rows, total] = await Promise.all([db.auditLog.findMany({ where, orderBy, skip, take }), db.auditLog.count({ where })]);
    // id is a BigInt, which JSON cannot carry.
    res.json({ items: rows.map((row) => ({ ...row, id: row.id.toString() })), total, limit, offset });
  });
  return r;
}
export { LIST as auditList };
