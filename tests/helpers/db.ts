import { db } from "@/server/db";
import { TEST_SCHEMA } from "./test-database";

let tableList: string | undefined;

/** Deletes all rows from every application table in the test schema. */
export async function resetDatabase(): Promise<void> {
  if (tableList === undefined) {
    const rows = await db.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = ${TEST_SCHEMA} AND tablename <> '_prisma_migrations'
    `;
    tableList = rows
      .map(({ tablename }) => `"${TEST_SCHEMA}"."${tablename}"`)
      .join(", ");
  }
  if (tableList) {
    await db.$executeRawUnsafe(`TRUNCATE TABLE ${tableList} CASCADE`);
  }
}
