import "server-only";
import { z } from "zod";

/**
 * Server-side environment, validated once at startup so a misconfigured
 * deployment fails fast with a clear message instead of failing at runtime.
 * Error messages name the variable but never echo its value.
 */
export const serverEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  DATABASE_URL: z.url({
    protocol: /^postgres(ql)?$/,
    error: "must be a postgres:// or postgresql:// connection string",
  }),
  // Optional PEM CA certificate used to verify the database server's TLS
  // certificate (Supabase: Project Settings -> Database -> SSL Configuration).
  DATABASE_CA_CERT: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z
      .string()
      .includes("-----BEGIN CERTIFICATE-----", {
        error: "must be a PEM-encoded certificate",
      })
      .optional(),
  ),
  BETTER_AUTH_SECRET: z
    .string()
    .min(32, "must be at least 32 characters of random data"),

  // Cloudflare R2 (S3-compatible). Server-side only: these must never reach
  // the browser. The endpoint is derived from the account id.
  R2_ACCOUNT_ID: z
    .string()
    .regex(
      /^[A-Za-z0-9]{16,128}$/,
      "must be the Cloudflare account id (letters and digits, no URL)",
    ),
  R2_ACCESS_KEY_ID: z
    .string()
    .regex(/^[A-Za-z0-9]{16,128}$/, "must be an R2 access key id"),
  R2_SECRET_ACCESS_KEY: z
    .string()
    .min(32, "must be an R2 secret access key")
    .max(256),
  R2_BUCKET: z
    .string()
    .regex(
      /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/,
      "must be a bucket name (lowercase letters, digits and hyphens)",
    ),
  BETTER_AUTH_URL: z
    .url({ protocol: /^https?$/, error: "must be an http(s) URL" })
    .refine((value) => !value.endsWith("/"), "must not end with a slash"),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function parseServerEnv(
  source: Record<string, string | undefined>,
): ServerEnv {
  const result = serverEnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return result.data;
}

export const env = parseServerEnv(process.env);
