import { execFileSync } from "node:child_process";
import path from "node:path";
import {
  assertSafeTestDatabaseUrl,
  readTestDatabaseUrl,
} from "./test-database";

/** Runs once before the integration suite: verify the target, then migrate it. */
export default function setup() {
  const url = assertSafeTestDatabaseUrl(readTestDatabaseUrl());

  // Apply the real migrations (the same ones production uses) to the test schema.
  const prismaCli = path.resolve("node_modules", "prisma", "build", "index.js");
  execFileSync(process.execPath, [prismaCli, "migrate", "deploy"], {
    env: { ...process.env, DIRECT_URL: url },
    stdio: "inherit",
  });
}
