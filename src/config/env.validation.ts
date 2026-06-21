import { z } from "zod";

// Validated at boot via ConfigModule's `validate` hook — the app fails fast on bad config.
export const envSchema = z
  .object({
    DATABASE_URL: z.string().url(),
    DIRECT_URL: z.string().url().optional(),
    REDIS_URL: z.string().url().default("redis://localhost:6379"),
    JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
    JWT_EXPIRES_IN: z.string().default("15m"),
    JWT_ISSUER: z.string().default("loyaltykit"),
    JWT_AUDIENCE: z.string().default("loyaltykit"),
    METRICS_TOKEN: z.string().optional(),
    // Impersonation access tokens expire faster than a normal login so a support session can't linger.
    IMPERSONATION_TTL: z.string().default("10m"),
    PORT: z.coerce.number().int().positive().default(4001),
    FRONTEND_URL: z.string().url().default("http://localhost:4000"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  })
  // Validate known keys but let others through (FF_* feature flags, SENTRY_DSN, OTEL_*, etc.).
  .passthrough()
  // In production, reject dev-only placeholders that would otherwise ship as real secrets.
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== "production") return;
    if (env.JWT_SECRET.startsWith("change-me")) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["JWT_SECRET"],
        message: "JWT_SECRET must not be the placeholder default in production",
      });
    }
    if (/^https?:\/\/(localhost|127\.0\.0\.1)/.test(env.FRONTEND_URL)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["FRONTEND_URL"],
        message: "FRONTEND_URL must not point at localhost in production",
      });
    }
    if (!env.METRICS_TOKEN) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["METRICS_TOKEN"],
        message: "METRICS_TOKEN is required in production to secure the /metrics endpoint",
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    const issues = JSON.stringify(parsed.error.flatten().fieldErrors);
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return parsed.data;
}
