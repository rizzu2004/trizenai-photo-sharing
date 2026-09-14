import { config } from "dotenv";

/** Schema that integration tests are allowed to migrate and truncate. */
export const TEST_SCHEMA = "test";

/**
 * Refuses any database URL that is not explicitly the isolated test schema.
 * The integration suite truncates every table in that schema, so pointing it
 * anywhere else must fail loudly before a single query runs.
 */
export function assertSafeTestDatabaseUrl(value: string | undefined): string {
  if (!value) {
    throw new Error(
      "DATABASE_URL_TEST is not set. Point it at the DEV database with ?schema=test (see .env.example).",
    );
  }

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("DATABASE_URL_TEST is not a valid connection URL.");
  }

  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
    throw new Error(
      "DATABASE_URL_TEST must be a postgres:// or postgresql:// URL.",
    );
  }

  const schema = url.searchParams.get("schema");
  if (schema !== TEST_SCHEMA) {
    throw new Error(
      `Refusing to run integration tests: DATABASE_URL_TEST must target ?schema=${TEST_SCHEMA} (got ${
        schema ? `"${schema}"` : "no schema"
      }). The test suite deletes all data in that schema.`,
    );
  }

  return value;
}

/**
 * DATABASE_URL_TEST from the real environment (CI) or, locally, from
 * .env.local / .env without leaking the other variables into process.env.
 */
export function readTestDatabaseUrl(): string | undefined {
  if (process.env.DATABASE_URL_TEST) return process.env.DATABASE_URL_TEST;

  const fromFiles: Record<string, string> = {};
  config({ path: [".env.local", ".env"], processEnv: fromFiles, quiet: true });
  return fromFiles.DATABASE_URL_TEST;
}
