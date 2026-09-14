import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// The Prisma CLI does not read Next.js env files, so load them explicitly.
// Variables already set in the environment (shell, CI) take precedence.
config({ path: [".env.local", ".env"], quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Migrations run over the session pooler / direct connection. The app
    // itself connects through the transaction pooler (DATABASE_URL).
    url: process.env.DIRECT_URL,
  },
});
