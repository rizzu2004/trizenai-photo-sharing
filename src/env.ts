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
