import { z } from "zod";

export const AUTH_METHODS = ["none", "basic", "token", "oauth2"] as const;
export type AuthMethod = (typeof AUTH_METHODS)[number];

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    DATABASE_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\//, "must be a postgres:// or postgresql:// connection string"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    AUTH_METHODS: z
      .string()
      .default("none")
      .transform((s) => [...new Set(s.split(",").map((m) => m.trim()).filter(Boolean))])
      .pipe(z.array(z.enum(AUTH_METHODS)).min(1)),
  })
  .superRefine((c, ctx) => {
    if (c.AUTH_METHODS.includes("none") && c.AUTH_METHODS.length > 1) {
      ctx.addIssue({
        code: "custom",
        path: ["AUTH_METHODS"],
        message: '"none" cannot be combined with other methods',
      });
    }
    if (c.NODE_ENV === "production" && c.AUTH_METHODS.includes("none")) {
      ctx.addIssue({
        code: "custom",
        path: ["AUTH_METHODS"],
        message: '"none" is not allowed when NODE_ENV=production',
      });
    }
  });

export type Config = z.infer<typeof schema>;

/** Reads and validates configuration; throws with every problem listed. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
