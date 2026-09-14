import path from "node:path";
import { defineConfig } from "vitest/config";

const root = import.meta.dirname;

// Deterministic, non-secret values for code that validates env at import time.
// The R2 values are deliberately fake: tests use FakeStorage, and these
// override anything in the shell so a test can never reach the real bucket.
const baseTestEnv = {
  BETTER_AUTH_SECRET: "test-only-secret-not-used-anywhere-else-0000",
  BETTER_AUTH_URL: "http://localhost:3000",
  R2_ACCOUNT_ID: "testaccount0000000000000000000000",
  R2_ACCESS_KEY_ID: "testaccesskey0000000000000000000",
  R2_SECRET_ACCESS_KEY: "test-secret-access-key-not-a-real-credential",
  R2_BUCKET: "test-bucket-does-not-exist",
};

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(root, "src"),
      "server-only": path.resolve(root, "tests/helpers/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts"],
          env: {
            ...baseTestEnv,
            // Never connected to: unit tests do not touch the database.
            DATABASE_URL: "postgresql://unit:unit@127.0.0.1:1/unit",
          },
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          // Verifies DATABASE_URL_TEST targets ?schema=test, then migrates it.
          globalSetup: ["tests/helpers/global-setup.ts"],
          // Points the app's DATABASE_URL at the test schema and resets it per test.
          setupFiles: ["tests/helpers/integration-setup.ts"],
          // Tests share one schema and truncate it, so files run one at a time.
          fileParallelism: false,
          testTimeout: 30_000,
          hookTimeout: 120_000,
          env: baseTestEnv,
        },
      },
    ],
  },
});
