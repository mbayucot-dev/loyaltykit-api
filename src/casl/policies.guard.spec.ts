import { ForbiddenException } from "@nestjs/common";
import { PoliciesGuard } from "./policies.guard";
import { CaslAbilityFactory } from "./ability.factory";

function ctxFor(user: any) {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => null,
    getClass: () => null,
  } as any;
}

function make(handlers: any[]) {
  const reflector: any = { getAllAndOverride: () => handlers };
  const prisma: any = { permissionGrant: { findMany: jest.fn().mockResolvedValue([]) } };
  const cache: any = {
    version: jest.fn().mockResolvedValue(0),
    get: jest.fn().mockResolvedValue(null), // cache miss → reads prisma
    set: jest.fn().mockResolvedValue(undefined),
  };
  return {
    guard: new PoliciesGuard(reflector, new CaslAbilityFactory(), prisma, cache),
    prisma,
    cache,
  };
}

describe("PoliciesGuard", () => {
  it("allows when there are no policy handlers", async () => {
    const { guard } = make([]);
    await expect(guard.canActivate(ctxFor({ id: "u1", role: "MEMBER" }))).resolves.toBe(true);
  });

  it("allows when the ability satisfies the policy", async () => {
    const { guard } = make([(a: any) => a.can("manage", "User")]);
    await expect(guard.canActivate(ctxFor({ id: "u1", role: "ADMIN" }))).resolves.toBe(true);
  });

  it("forbids when the ability does not satisfy the policy", async () => {
    const { guard } = make([(a: any) => a.can("manage", "User")]);
    await expect(guard.canActivate(ctxFor({ id: "u1", role: "MEMBER" }))).rejects.toThrow(
      ForbiddenException,
    );
  });

  it("forbids when there is no authenticated user", async () => {
    const { guard } = make([(a: any) => a.can("read", "Member")]);
    await expect(guard.canActivate(ctxFor(undefined))).rejects.toThrow(ForbiddenException);
  });

  it("uses cached grants on a hit (skips the DB query)", async () => {
    const { guard, prisma, cache } = make([(a: any) => a.can("read", "Member")]);
    cache.get.mockResolvedValueOnce([]); // cache hit
    await expect(guard.canActivate(ctxFor({ id: "u1", role: "MEMBER" }))).resolves.toBe(true);
    expect(prisma.permissionGrant.findMany).not.toHaveBeenCalled();
  });

  it("reads grants scoped to the user's tenant on a cache miss", async () => {
    const { guard, prisma } = make([(a: any) => a.can("read", "Member")]);
    await guard.canActivate(ctxFor({ id: "u1", role: "MEMBER", tenantId: "t1" }));
    expect(prisma.permissionGrant.findMany).toHaveBeenCalledWith({
      where: { userId: "u1", tenantId: "t1" },
    });
  });
});
