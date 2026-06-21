import "dotenv/config";
import { defineConfig, env } from "prisma/config";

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
  datasource: {
    url: env("DIRECT_URL"),
  },
});
