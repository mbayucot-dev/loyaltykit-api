import "dotenv/config";
import { defineConfig } from "prisma/config";

// Prisma 7 moved CLI config out of package.json's `prisma` block into this file.
export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    // P7 no longer auto-seeds; this runs on `migrate reset`/`dev` and `prisma db seed`.
    seed: "ts-node -r tsconfig-paths/register prisma/seed.ts",
  },
  // Migrations + seed use the direct owner connection (bypasses RLS, writes cross-tenant).
  // The runtime client uses DATABASE_URL (the RLS-enforced app role) via schema.prisma.
  // `prisma generate` only reads the schema (no DB connection), so fall back to a placeholder
  // when DIRECT_URL is unset (e.g. the CI build/typecheck job); migrate/seed supply the real value.
  datasource: {
    url: process.env.DIRECT_URL ?? "postgresql://placeholder:placeholder@localhost:5432/placeholder",
  },
});
