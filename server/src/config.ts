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
    // The admin UI sign-in. Required unless AUTH_METHODS=none.
    ADMIN_USERNAME: z.string().trim().min(1).default("admin"),
    ADMIN_PASSWORD: z.string().min(12, "must be at least 12 characters").optional(),
    // Interface to listen on. Defaults to 127.0.0.1 with AUTH_METHODS=none (local only), otherwise 0.0.0.0.
    HOST: z.string().min(1).optional(),
    // Number of reverse proxies in front of the server (1 on Render), so client IPs and https are seen correctly.
    TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),
  })
  .superRefine((c, ctx) => {
    if (c.AUTH_METHODS.includes("none") && c.AUTH_METHODS.length > 1) {
      ctx.addIssue({
        code: "custom",
        path: ["AUTH_METHODS"],
        message: '"none" cannot be combined with other methods',
      });
    }
    if (!c.AUTH_METHODS.includes("none") && !c.ADMIN_PASSWORD) {
      ctx.addIssue({ code: "custom", path: ["ADMIN_PASSWORD"], message: "is required when authentication is enabled" });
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
