import { TenantsService } from "./tenants.service";
import { ForbiddenError, NotFoundError } from "@/common/errors/domain.error";

function make() {
  const prisma: any = {
    tenant: {
      findUnique: jest.fn().mockResolvedValue({ id: "t1", name: "Acme", deletedAt: null }),
      update: jest.fn().mockResolvedValue({ id: "t1", name: "New" }),
    },
  };
  const tenant: any = {
    require: () => ({ tenantId: "t1", userId: "u1", role: "ADMIN" }),
    get: () => ({ tenantId: "t1", userId: "u1" }),
  };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  return { service: new TenantsService(prisma, tenant, audit), prisma, audit };
}

describe("TenantsService", () => {
  it("returns the current tenant", async () => {
    const { service, prisma } = make();
    await service.getMine();
    expect(prisma.tenant.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "t1" } }),
    );
  });

  it("updates the current tenant", async () => {
    const { service, prisma } = make();
    const res = await service.updateMine({ name: "New" });
    expect(prisma.tenant.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "t1" }, data: { name: "New" } }),
    );
    expect(res.name).toBe("New");
  });

  describe("softDelete", () => {
    it("rejects non-platform-admins", async () => {
      const { service } = make();
      await expect(
        service.softDelete({ isPlatformAdmin: false } as any, "t1"),
      ).rejects.toBeInstanceOf(ForbiddenError);
    });

    it("404s an unknown or already-deleted tenant", async () => {
      const { service, prisma } = make();
      prisma.tenant.findUnique.mockResolvedValue(null);
      await expect(
        service.softDelete({ isPlatformAdmin: true } as any, "x"),
      ).rejects.toBeInstanceOf(NotFoundError);
    });

    it("sets deletedAt for a platform admin", async () => {
      const { service, prisma } = make();
      await service.softDelete({ isPlatformAdmin: true } as any, "t1");
      expect(prisma.tenant.update).toHaveBeenCalledWith({
        where: { id: "t1" },
        data: { deletedAt: expect.any(Date) },
      });
    });

    it("attributes the audit entry to the TARGET tenant, not the caller's context", async () => {
      const { service, prisma, audit } = make();
      prisma.tenant.findUnique.mockResolvedValue({ id: "target", deletedAt: null });
      await service.softDelete({ isPlatformAdmin: true } as any, "target");
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ entityId: "target", action: "DELETE", tenantId: "target" }),
      );
    });
  });

  describe("restore", () => {
    it("rejects non-platform-admins", async () => {
      const { service } = make();
      await expect(service.restore({ isPlatformAdmin: false } as any, "t1")).rejects.toBeInstanceOf(
        ForbiddenError,
      );
    });

    it("404s a tenant that isn't soft-deleted", async () => {
      const { service, prisma } = make();
      prisma.tenant.findUnique.mockResolvedValue({ id: "t1", deletedAt: null });
      await expect(service.restore({ isPlatformAdmin: true } as any, "t1")).rejects.toBeInstanceOf(
        NotFoundError,
      );
    });

    it("clears deletedAt for a platform admin", async () => {
      const { service, prisma } = make();
      prisma.tenant.findUnique.mockResolvedValue({ id: "t1", deletedAt: new Date() });
      await service.restore({ isPlatformAdmin: true } as any, "t1");
      expect(prisma.tenant.update).toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: "t1" }, data: { deletedAt: null } }),
      );
    });

    it("attributes the audit entry to the TARGET tenant, not the caller's context", async () => {
      const { service, prisma, audit } = make();
      prisma.tenant.findUnique.mockResolvedValue({ id: "target", deletedAt: new Date() });
      await service.restore({ isPlatformAdmin: true } as any, "target");
      expect(audit.record).toHaveBeenCalledWith(
        expect.objectContaining({ entityId: "target", action: "RESTORE", tenantId: "target" }),
      );
    });
  });
});
