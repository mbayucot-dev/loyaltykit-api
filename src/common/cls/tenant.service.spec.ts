import { TenantService } from "./tenant.service";

function makeCls() {
  const store: Record<string, unknown> = {};
  return {
    set: (k: string, v: unknown) => {
      store[k] = v;
    },
    get: (k: string) => store[k],
    run: (fn: () => unknown) => fn(),
    _store: store,
  } as any;
}

describe("TenantService", () => {
  it("round-trips context through CLS", () => {
    const svc = new TenantService(makeCls());
    svc.set({ tenantId: "t1", userId: "u1", role: "ADMIN" });
    expect(svc.get()).toEqual({ tenantId: "t1", userId: "u1", role: "ADMIN" });
    expect(svc.require()).toEqual({ tenantId: "t1", userId: "u1", role: "ADMIN" });
  });

  it("require() throws when no tenant is set", () => {
    const svc = new TenantService(makeCls());
    expect(() => svc.require()).toThrow(/TenantContext not set/);
  });

  it("runAsTenant binds a tenant for the callback", async () => {
    const cls = makeCls();
    const svc = new TenantService(cls);
    const seen = await svc.runAsTenant("t9", async () => svc.get().tenantId);
    expect(seen).toBe("t9");
  });

  it("withTenantTx sets the GUC and the rlsInTx flag around the transaction", async () => {
    const cls = makeCls();
    const svc = new TenantService(cls);
    svc.set({ tenantId: "t1", userId: "u1", role: "ADMIN" });

    const executeRaw = jest.fn().mockResolvedValue(undefined);
    const prisma = {
      $transaction: (cb: (tx: any) => any) => cb({ $executeRaw: executeRaw }),
    } as any;

    const result = await svc.withTenantTx(prisma, async () => "done");
    expect(result).toBe("done");
    expect(executeRaw).toHaveBeenCalled(); // set_config ran inside the tx
    expect(cls._store.rlsInTx).toBe(false); // reset afterward
  });
});
