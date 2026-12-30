import "server-only";
import { z } from "zod";

/**
 * Server-side environment, validated once at startup so a misconfigured
 * deployment fails fast with a clear message instead of failing at runtime.
 * Error messages name the variable but never echo its value.
 */
export const STORAGE_DRIVERS = ["local", "r2", "supabase"] as const;
export type StorageDriver = (typeof STORAGE_DRIVERS)[number];

/** The four variables the R2 adapter cannot run without. */
export const R2_VARIABLES = [
  "R2_ACCOUNT_ID",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET",
] as const;

const SUPABASE_VARIABLES = [
  "SUPABASE_PROJECT_REF",
  "SUPABASE_REGION",
  "SUPABASE_ACCESS_KEY_ID",
  "SUPABASE_SECRET_ACCESS_KEY",
  "SUPABASE_BUCKET",
] as const;

/** Cloud storage is always selected explicitly. */
export function resolveStorageDriver(source: {
  STORAGE_DRIVER?: StorageDriver;
}): StorageDriver {
  return source.STORAGE_DRIVER ?? "local";
}

const baseServerEnvSchema = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),

  // Storage backend. See resolveStorageDriver for the default.
  STORAGE_DRIVER: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.enum(STORAGE_DRIVERS).optional(),
  ),
  // Where the local driver keeps its files. Defaults to `.storage` in the
  // project directory (gitignored).
  LOCAL_STORAGE_DIR: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional(),
  ),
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
  // the browser. The endpoint is derived from the account id. They are only
  // required when the R2 driver is selected (see the refinement below), so a
  // local checkout needs no cloud credentials at all.
  R2_ACCOUNT_ID: z
    .string()
    .regex(
      /^[A-Za-z0-9]{16,128}$/,
      "must be the Cloudflare account id (letters and digits, no URL)",
    )
    .optional(),
  R2_ACCESS_KEY_ID: z
    .string()
    .regex(/^[A-Za-z0-9]{16,128}$/, "must be an R2 access key id")
    .optional(),
  R2_SECRET_ACCESS_KEY: z
    .string()
    .min(32, "must be an R2 secret access key")
    .max(256)
    .optional(),
  R2_BUCKET: z
    .string()
    .regex(
      /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/,
      "must be a bucket name (lowercase letters, digits and hyphens)",
    )
    .optional(),
  SUPABASE_PROJECT_REF: z
    .string()
    .regex(/^[a-z0-9]{20}$/)
    .optional(),
  SUPABASE_REGION: z
    .string()
    .regex(/^[a-z0-9-]+$/)
    .optional(),
  SUPABASE_ACCESS_KEY_ID: z.string().trim().min(1).optional(),
  SUPABASE_SECRET_ACCESS_KEY: z.string().trim().min(1).optional(),
  SUPABASE_BUCKET: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/)
    .optional(),
  BETTER_AUTH_URL: z
    .url({ protocol: /^https?$/, error: "must be an http(s) URL" })
    .refine((value) => !value.endsWith("/"), "must not end with a slash"),
});

export const serverEnvSchema = baseServerEnvSchema.superRefine((value, ctx) => {
  const driver = resolveStorageDriver(value);
  if (driver === "local") return;
  const required = driver === "supabase" ? SUPABASE_VARIABLES : R2_VARIABLES;
  for (const name of required) {
    if (value[name] === undefined) {
      ctx.addIssue({
        code: "custom",
        path: [name],
        message: `is required when the storage driver is "${driver}"`,
      });
    }
  }
});

export type ServerEnv = z.infer<typeof serverEnvSchema> & {
  /** The resolved backend, never undefined (see resolveStorageDriver). */
  storageDriver: StorageDriver;
};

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
  return { ...result.data, storageDriver: resolveStorageDriver(result.data) };
}

export const env = parseServerEnv(process.env);
