import { ConflictException, UnauthorizedException } from "@nestjs/common";
import * as bcrypt from "bcrypt";
import { AuthService } from "./auth.service";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/common/errors/domain.error";

// bcrypt is a native addon — mock the module rather than spying on its frozen exports.
jest.mock("bcrypt");
const mockBcrypt = bcrypt as jest.Mocked<typeof bcrypt>;

const dbUser = {
  id: "u1",
  email: "admin@acme.com",
  name: "Admin",
  role: "ADMIN",
  tenantId: "t1",
  isPlatformAdmin: true,
  passwordHash: "hashed",
};

function makeService() {
  const prisma: any = {
    user: { findUnique: jest.fn(), create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn() },
    tenant: { create: jest.fn(), findUnique: jest.fn(), findMany: jest.fn() },
    refreshToken: {
      create: jest.fn().mockResolvedValue({ id: "rt1" }),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    $transaction: jest.fn((cb: any) => cb(prisma)),
  };
  const jwt: any = { sign: jest.fn().mockReturnValue("signed.jwt") };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  const config: any = { get: jest.fn((_k: string, d?: string) => d) };
  return { service: new AuthService(prisma, jwt, audit, config), prisma, jwt, audit, config };
}

describe("AuthService", () => {
  describe("login", () => {
    it("returns access + refresh tokens on valid credentials", async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue({ ...dbUser, tenant: { deletedAt: null } });
      mockBcrypt.compare.mockResolvedValue(true as never);

      const res = await service.login({ email: dbUser.email, password: "pw" } as any);
      expect(res.accessToken).toBe("signed.jwt");
      expect(res.refreshToken).toEqual(expect.any(String));
      expect(res.user).not.toHaveProperty("passwordHash");
      expect(prisma.refreshToken.create).toHaveBeenCalled();
    });

    it("rejects login for a soft-deleted tenant", async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue({ ...dbUser, tenant: { deletedAt: new Date() } });
      mockBcrypt.compare.mockResolvedValue(true as never);
      await expect(
        service.login({ email: dbUser.email, password: "pw" } as any),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it("rejects unknown email", async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(service.login({ email: "x", password: "y" } as any)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it("rejects bad password", async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue(dbUser);
      mockBcrypt.compare.mockResolvedValue(false as never);
      await expect(
        service.login({ email: dbUser.email, password: "bad" } as any),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe("register", () => {
    it("creates a new tenant + user for a fresh slug", async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.tenant.findUnique.mockResolvedValue(null);
      prisma.tenant.create.mockResolvedValue({ id: "t1", slug: "acme" });
      mockBcrypt.hash.mockResolvedValue("hashed" as never);
      prisma.user.create.mockResolvedValue(dbUser);

      const res = await service.register({
        email: "a@b.com",
        password: "pw",
        name: "A",
        tenantSlug: "acme",
      } as any);
      expect(res.accessToken).toBe("signed.jwt");
      expect(prisma.tenant.create).toHaveBeenCalled();
    });

    it("rejects a duplicate email", async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue(dbUser);
      await expect(service.register({ email: dbUser.email } as any)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it("rejects an existing tenant slug (no joining via public signup)", async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue(null);
      prisma.tenant.findUnique.mockResolvedValue({ id: "t1", slug: "acme" });
      await expect(
        service.register({ email: "new@b.com", tenantSlug: "acme" } as any),
      ).rejects.toBeInstanceOf(ConflictError);
      expect(prisma.tenant.create).not.toHaveBeenCalled();
    });
  });

  describe("refresh", () => {
    it("rotates a valid refresh token", async () => {
      const { service, prisma } = makeService();
      prisma.refreshToken.findUnique.mockResolvedValue({
        tokenHash: "h",
        userId: "u1",
        revokedAt: null,
        expiresAt: new Date(Date.now() + 10_000),
      });
      prisma.user.findUnique.mockResolvedValue({ ...dbUser, tenant: { deletedAt: null } });
      prisma.refreshToken.create.mockResolvedValue({ id: "rt2" });

      const res = await service.refresh("raw-token");
      expect(res.accessToken).toBe("signed.jwt");
      expect(res.refreshToken).toEqual(expect.any(String));
      expect(prisma.refreshToken.updateMany).toHaveBeenCalled(); // old token revoked
    });

    it("rejects an unknown token", async () => {
      const { service, prisma } = makeService();
      prisma.refreshToken.findUnique.mockResolvedValue(null);
      await expect(service.refresh("x")).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it("rejects a token revoked beyond the grace window", async () => {
      const { service, prisma } = makeService();
      prisma.refreshToken.findUnique.mockResolvedValue({
        tokenHash: "h",
        userId: "u1",
        revokedAt: new Date(Date.now() - 60_000),
        expiresAt: new Date(Date.now() + 1000),
      });
      await expect(service.refresh("x")).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it("tolerates a concurrent-refresh race within the grace window (re-issues from the active head)", async () => {
      const { service, prisma } = makeService();
      prisma.refreshToken.findUnique.mockResolvedValue({
        tokenHash: "old",
        userId: "u1",
        revokedAt: new Date(Date.now() - 2_000),
        expiresAt: new Date(Date.now() + 1000),
      });
      prisma.refreshToken.findFirst.mockResolvedValue({
        tokenHash: "head",
        userId: "u1",
        revokedAt: null,
        expiresAt: new Date(Date.now() + 10_000),
      });
      prisma.user.findUnique.mockResolvedValue({ ...dbUser, tenant: { deletedAt: null } });
      prisma.refreshToken.create.mockResolvedValue({ id: "rt3" });

      const res = await service.refresh("raced-token");
      expect(res.accessToken).toBe("signed.jwt");
      expect(prisma.refreshToken.findFirst).toHaveBeenCalled();
    });

    it("rejects an expired token", async () => {
      const { service, prisma } = makeService();
      prisma.refreshToken.findUnique.mockResolvedValue({
        tokenHash: "h",
        userId: "u1",
        revokedAt: null,
        expiresAt: new Date(Date.now() - 1000),
      });
      await expect(service.refresh("x")).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe("logout", () => {
    it("revokes the token", async () => {
      const { service, prisma } = makeService();
      const res = await service.logout("raw");
      expect(res).toEqual({ success: true });
      expect(prisma.refreshToken.updateMany).toHaveBeenCalled();
    });
  });

  describe("listTenants", () => {
    it("returns all tenants for a platform admin", async () => {
      const { service, prisma } = makeService();
      prisma.tenant.findMany.mockResolvedValue([{ id: "t1" }, { id: "t2" }]);
      await service.listTenants({ isPlatformAdmin: true, tenantId: "t1" } as any);
      expect(prisma.tenant.findMany.mock.calls[0][0].where).toEqual({ deletedAt: null });
    });

    it("returns only own tenant otherwise", async () => {
      const { service, prisma } = makeService();
      prisma.tenant.findMany.mockResolvedValue([]);
      await service.listTenants({ isPlatformAdmin: false, tenantId: "t1" } as any);
      expect(prisma.tenant.findMany.mock.calls[0][0].where).toEqual({ id: "t1", deletedAt: null });
    });
  });

  describe("switchTenant", () => {
    it("rejects non-platform-admins", async () => {
      const { service } = makeService();
      await expect(
        service.switchTenant({ isPlatformAdmin: false } as any, "t2"),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });

    it("404s an unknown tenant", async () => {
      const { service, prisma } = makeService();
      prisma.tenant.findUnique.mockResolvedValue(null);
      await expect(
        service.switchTenant({ isPlatformAdmin: true, id: "u1" } as any, "t2"),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("switches and returns an ADMIN identity in the new tenant", async () => {
      const { service, prisma } = makeService();
      prisma.tenant.findUnique.mockResolvedValue({ id: "t2" });
      prisma.user.findUnique.mockResolvedValue(dbUser);
      const res = await service.switchTenant({ isPlatformAdmin: true, id: "u1" } as any, "t2");
      expect(res.user.tenantId).toBe("t2");
      expect(res.user.role).toBe("ADMIN");
    });
  });

  describe("listUsers", () => {
    it("rejects non-admins", async () => {
      const { service } = makeService();
      await expect(service.listUsers({ role: "MEMBER" } as any)).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    });
    it("lists tenant users for admins", async () => {
      const { service, prisma } = makeService();
      prisma.user.findMany.mockResolvedValue([]);
      await service.listUsers({ role: "ADMIN", tenantId: "t1" } as any);
      expect(prisma.user.findMany).toHaveBeenCalled();
    });
  });

  describe("impersonate", () => {
    // Only a platform admin may impersonate now.
    const platformAdmin = {
      role: "ADMIN",
      id: "u1",
      email: "admin@acme.com",
      tenantId: "t1",
      isPlatformAdmin: true,
    } as any;

    it("rejects a tenant ADMIN who is not a platform admin", async () => {
      const { service } = makeService();
      await expect(
        service.impersonate(
          { role: "ADMIN", isPlatformAdmin: false, id: "u1", tenantId: "t1" } as any,
          "u2",
          "support",
        ),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });
    it("rejects nested impersonation", async () => {
      const { service } = makeService();
      await expect(
        service.impersonate({ ...platformAdmin, act: { sub: "x", email: "y" } }, "u2", "support"),
      ).rejects.toBeInstanceOf(ConflictError);
    });
    it("rejects self-impersonation", async () => {
      const { service } = makeService();
      await expect(service.impersonate(platformAdmin, "u1", "support")).rejects.toBeInstanceOf(
        ValidationError,
      );
    });
    it("404s a target outside the tenant", async () => {
      const { service, prisma } = makeService();
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(service.impersonate(platformAdmin, "u2", "support")).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });
    it("returns the impersonated identity, writes an audit row, and uses a short-lived token", async () => {
      const { service, prisma, jwt, audit, config } = makeService();
      prisma.user.findFirst.mockResolvedValue({
        id: "u2",
        email: "m@acme.com",
        name: "M",
        role: "MEMBER",
        tenantId: "t1",
        isPlatformAdmin: false,
      });
      const res = await service.impersonate(platformAdmin, "u2", "debugging a ticket");

      expect(res.user.impersonating).toBe(true);
      expect(res.user.actor.sub).toBe("u1");
      // Audit entry: actor = caller, target = impersonated user, with the reason.
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({
          entity: "User",
          entityId: "u2",
          tenantId: "t1",
          changes: {
            impersonation: {
              actorId: "u1",
              actorEmail: "admin@acme.com",
              reason: "debugging a ticket",
            },
          },
        }),
      );
      // Shorter TTL than a normal login.
      expect(config.get).toHaveBeenCalledWith("IMPERSONATION_TTL", "10m");
      expect(jwt.sign).toHaveBeenLastCalledWith(
        expect.objectContaining({ act: { sub: "u1", email: "admin@acme.com" } }),
        { expiresIn: "10m" },
      );
    });
  });

  describe("stopImpersonation", () => {
    it("rejects when not impersonating", async () => {
      const { service } = makeService();
      await expect(service.stopImpersonation({} as any)).rejects.toBeInstanceOf(ForbiddenError);
    });
    it("reverts to the original actor", async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue(dbUser);
      const res = await service.stopImpersonation({
        act: { sub: "u1", email: "admin@acme.com" },
      } as any);
      expect(res.user.email).toBe("admin@acme.com");
    });
    it("404s when the original actor is gone", async () => {
      const { service, prisma } = makeService();
      prisma.user.findUnique.mockResolvedValue(null);
      await expect(
        service.stopImpersonation({ act: { sub: "u1", email: "x" } } as any),
      ).rejects.toBeInstanceOf(NotFoundError);
    });
  });
});
