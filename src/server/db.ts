import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import type { PoolConfig } from "pg";
import { PrismaClient } from "@/generated/prisma/client";
import { env } from "@/env";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * TLS policy for database connections:
 * - an explicit `sslmode` in the URL is honoured as-is by node-postgres;
 * - local databases (development machines, CI service containers) skip TLS;
 * - every other connection is encrypted. When `caCert` (the provider's CA
 *   certificate, e.g. Supabase's) is set, the server's identity is verified
 *   too; without it the connection is encrypted but not authenticated.
 */
export function databaseSslConfig(
  url: URL,
  caCert?: string,
): PoolConfig["ssl"] | undefined {
  if (url.searchParams.has("sslmode")) return undefined;
  if (LOCAL_HOSTS.has(url.hostname)) return false;
  return caCert
    ? { ca: caCert, rejectUnauthorized: true }
    : { rejectUnauthorized: false };
}

/**
 * Creates a Prisma client backed by node-postgres.
 *
 * A `?schema=` parameter on the connection string selects a non-default
 * Postgres schema (the integration tests use `schema=test`). node-postgres
 * does not understand that parameter, so it is handed to the adapter instead,
 * which qualifies every generated query with the schema name. This keeps
 * working through Supabase's transaction pooler, where `SET search_path`
 * would not persist between queries.
 */
export function createPrismaClient(
  connectionString: string,
  caCert?: string,
): PrismaClient {
  const url = new URL(connectionString);
  const schema = url.searchParams.get("schema") ?? undefined;
  url.searchParams.delete("schema");

  const adapter = new PrismaPg(
    {
      connectionString: url.toString(),
      ssl: databaseSslConfig(url, caCert),
      connectionTimeoutMillis: 10_000,
    },
    schema ? { schema } : undefined,
  );
  return new PrismaClient({ adapter });
}

// Reuse one client across hot reloads in development.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db =
  globalForPrisma.prisma ??
  createPrismaClient(env.DATABASE_URL, env.DATABASE_CA_CERT);

if (env.NODE_ENV !== "production") {
  globalForPrisma.prisma = db;
}
