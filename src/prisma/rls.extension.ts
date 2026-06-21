import { Prisma } from "@/generated/prisma/client";
import type { ClsService } from "nestjs-cls";

/**
 * Propagates the CLS tenant to Postgres as `app.current_tenant` so RLS policies apply.
 *
 * Batches a transaction-scoped `set_config` with each model query in one transaction (same
 * connection, PgBouncer-safe). Scoped to `$allModels` so it never intercepts the raw
 * `set_config` (no recursion), and skips when:
 *   - no tenant in context (pre-tenant flows: login/refresh), or
 *   - already inside a tenant tx (`rlsInTx`), where the GUC is set once at tx start.
 */
export function rlsExtension(cls: ClsService) {
  return Prisma.defineExtension((client) =>
    client.$extends({
      query: {
        $allModels: {
          async $allOperations({ args, query }) {
            const tenantId = cls.get<string | undefined>("tenantId");
            const op = query(args);
            if (!tenantId || cls.get<boolean>("rlsInTx")) return op;

            const [, result] = await (client as any).$transaction([
              (client as any)
                .$executeRaw`SELECT set_config('app.current_tenant', ${tenantId}, true)`,
              op,
            ]);
            return result;
          },
        },
      },
    }),
  );
}
