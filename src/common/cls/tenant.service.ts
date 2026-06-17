import { Injectable } from "@nestjs/common";
import { ClsService } from "nestjs-cls";

type TenantContext = { tenantId: string; userId: string; role: string };

@Injectable()
export class TenantService {
  constructor(private readonly cls: ClsService) {}

  set(ctx: TenantContext) {
    this.cls.set("tenantId", ctx.tenantId);
    this.cls.set("userId", ctx.userId);
    this.cls.set("role", ctx.role);
  }

  get(): TenantContext {
    return {
      tenantId: this.cls.get("tenantId"),
      userId: this.cls.get("userId"),
      role: this.cls.get("role"),
    };
  }

  // Throws if called outside a request context
  require(): TenantContext {
    const ctx = this.get();
    if (!ctx.tenantId) throw new Error("TenantContext not set — missing TenantGuard?");
    return ctx;
  }

  // Run `fn` inside an interactive transaction with the RLS tenant GUC set once on its
  // connection. The `rlsInTx` flag tells the Prisma RLS extension not to re-wrap inner ops.
  async withTenantTx<T>(
    prisma: { $transaction: (cb: (tx: any) => Promise<T>) => Promise<T> },
    fn: (tx: any) => Promise<T>,
  ): Promise<T> {
    const { tenantId } = this.require();
    this.cls.set("rlsInTx", true);
    try {
      return await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.current_tenant', ${tenantId}, true)`;
        return fn(tx);
      });
    } finally {
      this.cls.set("rlsInTx", false);
    }
  }

  // Run `fn` in a fresh CLS context bound to a tenant — for background workers that have a
  // tenantId (e.g. from a job) but no request context.
  runAsTenant<T>(tenantId: string, fn: () => Promise<T>): Promise<T> {
    return this.cls.run(async () => {
      this.cls.set("tenantId", tenantId);
      return fn();
    });
  }
}
