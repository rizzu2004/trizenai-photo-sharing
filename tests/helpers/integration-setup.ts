import { afterAll, beforeEach } from "vitest";
import {
  assertSafeTestDatabaseUrl,
  readTestDatabaseUrl,
} from "./test-database";

// Must happen before any app module reads the environment, hence the dynamic
// imports below: the app's database client only ever sees the test schema.
process.env.DATABASE_URL = assertSafeTestDatabaseUrl(readTestDatabaseUrl());

const { db } = await import("@/server/db");
const { resetDatabase } = await import("./db");

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await db.$disconnect();
});
