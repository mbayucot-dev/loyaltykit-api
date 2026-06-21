import { UnauthorizedException } from "@nestjs/common";
import { JwtStrategy } from "./jwt.strategy";

describe("JwtStrategy", () => {
  const config = { getOrThrow: () => "test-secret", get: jest.fn() } as any;

  function makeStrategy(tenantStatus: "active" | "deleted" | "missing" = "active") {
    const tenant =
      tenantStatus === "missing"
        ? null
        : tenantStatus === "deleted"
          ? { deletedAt: new Date() }
          : { deletedAt: null };
    const prisma = {
      tenant: { findUnique: jest.fn().mockResolvedValue(tenant) },
    } as any;
    return { strategy: new JwtStrategy(config, prisma), prisma };
  }

  it("maps a JWT payload to the request user", async () => {
    const { strategy } = makeStrategy();
    const user = await strategy.validate({
      sub: "u1",
      email: "a@b.com",
      tenantId: "t1",
      role: "ADMIN",
      isPlatformAdmin: true,
    } as any);
    expect(user).toEqual({
      id: "u1",
      email: "a@b.com",
      tenantId: "t1",
      role: "ADMIN",
      isPlatformAdmin: true,
      act: undefined,
    });
  });

  it("defaults isPlatformAdmin to false and carries the actor claim", async () => {
    const { strategy } = makeStrategy();
    const act = { sub: "admin", email: "admin@acme.com" };
    const user = await strategy.validate({
      sub: "u2",
      email: "m@b.com",
      tenantId: "t1",
      role: "MEMBER",
      act,
    } as any);
    expect(user.isPlatformAdmin).toBe(false);
    expect(user.act).toEqual(act);
  });

  it("throws UnauthorizedException when the tenant is soft-deleted", async () => {
    const { strategy } = makeStrategy("deleted");
    await expect(
      strategy.validate({ sub: "u1", email: "a@b.com", tenantId: "t1", role: "ADMIN" } as any),
    ).rejects.toThrow(UnauthorizedException);
  });

  it("throws UnauthorizedException when the tenant no longer exists", async () => {
    const { strategy } = makeStrategy("missing");
    await expect(
      strategy.validate({ sub: "u1", email: "a@b.com", tenantId: "t1", role: "ADMIN" } as any),
    ).rejects.toThrow(UnauthorizedException);
  });
});
