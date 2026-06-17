import { StaffService } from "./staff.service";
import { NotFoundError } from "@/common/errors/domain.error";
import { GrantEffect } from "@/generated/prisma/client";

function make() {
  const tx: any = {
    permissionGrant: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma: any = {
    user: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: "u1", email: "a@x.com", role: "ADMIN", permissionGrants: [] }]),
      findFirst: jest.fn().mockResolvedValue({ id: "u2", tenantId: "t1", role: "MEMBER" }),
      update: jest.fn().mockResolvedValue({ id: "u2", email: "b@x.com", role: "MANAGER" }),
    },
    permissionGrant: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ action: "create", subject: "Campaign", effect: "ALLOW" }]),
    },
  };
  const tenant: any = {
    require: () => ({ tenantId: "t1" }),
    withTenantTx: (_p: any, fn: any) => fn(tx),
  };
  const cache: any = { invalidate: jest.fn().mockResolvedValue(undefined) };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  return { service: new StaffService(prisma, tenant, cache, audit), prisma, tx, cache, audit };
}

describe("StaffService", () => {
  it("lists staff scoped to the tenant with their grants", async () => {
    const { service, prisma } = make();
    await service.listStaff();
    expect(prisma.user.findMany.mock.calls[0][0].where).toEqual({ tenantId: "t1" });
    expect(prisma.user.findMany.mock.calls[0][0].select.permissionGrants).toBeTruthy();
  });

  it("updates a staff member's role and audits the before/after", async () => {
    const { service, prisma, audit } = make();
    const res = await service.updateRole("u2", { role: "MANAGER" } as any);
    expect(prisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "u2" }, data: { role: "MANAGER" } }),
    );
    expect(res.role).toBe("MANAGER");
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        entity: "User",
        entityId: "u2",
        changes: { role: { from: "MEMBER", to: "MANAGER" } },
      }),
    );
  });

  it("throws when updating a role for an unknown user", async () => {
    const { service, prisma } = make();
    prisma.user.findFirst.mockResolvedValueOnce(null);
    await expect(service.updateRole("ghost", { role: "MEMBER" } as any)).rejects.toThrow(
      NotFoundError,
    );
  });

  it("replaces a user's grants within the tenant scope, invalidates the cache, and audits the change", async () => {
    const { service, prisma, tx, cache, audit } = make();
    const grants = [{ action: "create", subject: "Campaign", effect: GrantEffect.ALLOW }];
    await service.setGrants("u2", { grants } as any);
    // Read + write are tenant-scoped, not userId-only.
    expect(tx.permissionGrant.deleteMany).toHaveBeenCalledWith({
      where: { userId: "u2", tenantId: "t1" },
    });
    expect(tx.permissionGrant.createMany.mock.calls[0][0].data[0]).toEqual(
      expect.objectContaining({ userId: "u2", tenantId: "t1" }),
    );
    expect(prisma.permissionGrant.findMany.mock.calls[0][0].where).toEqual({
      userId: "u2",
      tenantId: "t1",
    });
    expect(cache.invalidate).toHaveBeenCalledWith("grants:u2");
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ entity: "User", entityId: "u2", changes: { grants } }),
    );
  });

  it("exposes the permission catalog", () => {
    const { service } = make();
    const c = service.catalog();
    expect(c.actions).toContain("create");
    expect(c.subjects).toContain("Campaign");
    expect(c.roles.length).toBeGreaterThan(0);
  });
});
