import { z } from "zod";
import type { Prisma } from "./generated/prisma/client.js";

/** One attribute in an application's account or entitlement schema. */
export const attributeDefs = z
  .array(
    z
      .object({
        name: z.string().regex(/^[A-Za-z][A-Za-z0-9_]*$/, "letters, digits and _ only, starting with a letter"),
        type: z.enum(["string", "number", "boolean"]).default("string"),
        required: z.boolean().default(false),
        multiValued: z.boolean().default(false),
        description: z.string().max(500).optional(),
      })
      .strict(),
  )
  .max(200)
  .refine((defs) => new Set(defs.map((d) => d.name)).size === defs.length, "attribute names must be unique");

export type AttributeDef = z.infer<typeof attributeDefs>[number];

/** Built-in account attributes that every application accepts (used by the SCIM mapping). */
export const BUILT_IN = ["givenName", "familyName", "email", "externalId"];

export const attributesInput = z.record(z.string(), z.unknown()).transform((v) => v as Prisma.InputJsonObject);

/**
 * Checks attributes against a schema. An empty schema accepts anything;
 * otherwise unknown attributes are rejected, as a real target system would.
 */
export function checkAttributes(defs: AttributeDef[], attrs: Record<string, unknown>): string[] {
  if (defs.length === 0) return [];
  const errors: string[] = [];
  const byName = new Map(defs.map((d) => [d.name, d]));
  for (const [name, value] of Object.entries(attrs)) {
    const def = byName.get(name);
    if (!def) {
      if (!BUILT_IN.includes(name)) errors.push(`${name}: not in the application schema`);
      continue;
    }
    if (value === null) continue;
    const values = def.multiValued ? value : [value];
    if (!Array.isArray(values)) errors.push(`${name}: must be an array`);
    else if (values.some((v) => typeof v !== def.type)) errors.push(`${name}: must be ${def.type}`);
  }
  for (const def of defs) {
    if (def.required && (attrs[def.name] === undefined || attrs[def.name] === null)) {
      errors.push(`${def.name}: required`);
    }
  }
  return errors;
}
