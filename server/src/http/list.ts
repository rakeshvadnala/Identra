import { z } from "zod";
import { HttpError } from "./errors.js";

/** How one resource may be listed: which query parameters filter, sort and search. */
export interface ListSpec {
  /** Field → "string", "boolean", "uuid" (accepts "null") or the allowed enum values. */
  filters: Record<string, "string" | "boolean" | "uuid" | readonly string[]>;
  sort: readonly string[];
  search: readonly string[];
}

const paging = z.object({
  limit: z.coerce.number().int().min(1).max(500).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: string) => UUID.test(s);

function bad(detail: string): never {
  throw new HttpError(400, "Invalid query parameter", detail);
}

/**
 * Turns `?limit&offset&sort=a,-b&q=text&field=value` into Prisma findMany arguments.
 * Unknown filter and sort fields are rejected so clients learn about typos.
 */
export function parseList(query: Record<string, unknown>, spec: ListSpec) {
  const { limit, offset } = paging.parse(query);
  const where: Record<string, unknown> = {};

  for (const [field, type] of Object.entries(spec.filters)) {
    const raw = query[field];
    if (raw === undefined) continue;
    if (typeof raw !== "string") bad(`${field} must be given once`);
    if (type === "boolean") {
      if (raw !== "true" && raw !== "false") bad(`${field} must be true or false`);
      where[field] = raw === "true";
    } else if (type === "uuid") {
      if (raw !== "null" && !isUuid(raw)) bad(`${field} must be a UUID or null`);
      where[field] = raw === "null" ? null : raw;
    } else if (Array.isArray(type)) {
      if (!type.includes(raw)) bad(`${field} must be one of: ${type.join(", ")}`);
      where[field] = raw;
    } else {
      where[field] = raw;
    }
  }

  const q = query.q;
  if (typeof q === "string" && q.trim()) {
    where.OR = spec.search.map((f) => ({ [f]: { contains: q.trim(), mode: "insensitive" } }));
  }

  const orderBy: Record<string, "asc" | "desc">[] = [];
  if (typeof query.sort === "string" && query.sort) {
    for (const part of query.sort.split(",")) {
      const field = part.replace(/^-/, "");
      if (!spec.sort.includes(field)) bad(`cannot sort by ${field}; allowed: ${spec.sort.join(", ")}`);
      orderBy.push({ [field]: part.startsWith("-") ? "desc" : "asc" });
    }
  }
  orderBy.push({ id: "asc" }); // stable paging

  return { where, orderBy, skip: offset, take: limit, limit, offset };
}
