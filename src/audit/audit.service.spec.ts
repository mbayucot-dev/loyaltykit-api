import { AuditService } from "./audit.service";

function make(ctx: any = { tenantId: "t1", userId: "u1" }) {
  const prisma: any = {
    auditLog: {
      create: jest.fn().mockResolvedValue({}),
      findMany: jest.fn().mockResolvedValue([{ id: "a1" }]),
    },
  };
  const tenant: any = {
    get: () => ctx,
    require: () => ({ tenantId: "t1", userId: "u1", role: "ADMIN" }),
  };
  return { service: new AuditService(prisma, tenant), prisma };
}

describe("AuditService", () => {
  it("records an entry with actor + tenant from context", async () => {
    const { service, prisma } = make();
    await service.record({
      entity: "Member",
      entityId: "m1",
      action: "CREATE" as any,
      changes: { a: 1 },
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entity: "Member",
        entityId: "m1",
        action: "CREATE",
        actorId: "u1",
        tenantId: "t1",
      }),
    });
  });

  it("prefers an explicit tenantId override over the context tenant", async () => {
    const { service, prisma } = make({ tenantId: "caller", userId: "u1" });
    await service.record({
      entity: "Tenant",
      entityId: "target",
      action: "DELETE" as any,
      tenantId: "target",
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ tenantId: "target", actorId: "u1" }),
    });
  });

  it("never throws if the audit write fails (best-effort)", async () => {
    const { service, prisma } = make();
    prisma.auditLog.create.mockRejectedValueOnce(new Error("db down"));
    await expect(
      service.record({ entity: "X", entityId: "1", action: "UPDATE" as any }),
    ).resolves.toBeUndefined();
  });

  it("lists history for a record, newest first, tenant-scoped", async () => {
    const { service, prisma } = make();
    await service.list("Member", "m1");
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: "t1", entity: "Member", entityId: "m1" },
        orderBy: { createdAt: "desc" },
      }),
    );
  });
});
