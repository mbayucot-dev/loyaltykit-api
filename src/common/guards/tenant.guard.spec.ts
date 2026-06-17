import { TenantGuard } from "./tenant.guard";

function ctxWith(user: unknown) {
  return { switchToHttp: () => ({ getRequest: () => ({ user }) }) } as any;
}

describe("TenantGuard", () => {
  it("stores tenant context from the JWT user and allows", () => {
    const tenant = { set: jest.fn() } as any;
    const guard = new TenantGuard(tenant);
    const ok = guard.canActivate(ctxWith({ id: "u1", tenantId: "t1", role: "ADMIN" }));
    expect(ok).toBe(true);
    expect(tenant.set).toHaveBeenCalledWith({ tenantId: "t1", userId: "u1", role: "ADMIN" });
  });

  it("denies when there is no user", () => {
    const tenant = { set: jest.fn() } as any;
    const guard = new TenantGuard(tenant);
    expect(guard.canActivate(ctxWith(undefined))).toBe(false);
    expect(tenant.set).not.toHaveBeenCalled();
  });
});
