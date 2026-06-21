import { RewardsService } from "./rewards.service";
import { ConflictError, NotFoundError } from "@/common/errors/domain.error";

const reward = { id: "r1", tenantId: "t1", name: "Voucher", version: 2, deletedAt: null };

function make() {
  const prisma: any = {
    reward: {
      findMany: jest.fn().mockResolvedValue([reward]),
      count: jest.fn().mockResolvedValue(1),
      create: jest.fn().mockResolvedValue(reward),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn().mockResolvedValue(reward),
      findUnique: jest.fn().mockResolvedValue(reward),
      findFirst: jest.fn().mockResolvedValue(reward),
    },
    $transaction: jest.fn((arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma))),
  };
  const tenant: any = { require: () => ({ tenantId: "t1", userId: "u1", role: "ADMIN" }) };
  const cache: any = {
    version: jest.fn().mockResolvedValue(0),
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
    invalidate: jest.fn().mockResolvedValue(undefined),
  };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  return { service: new RewardsService(prisma, tenant, cache, audit), prisma, cache, audit };
}

describe("RewardsService", () => {
  it("lists non-deleted rewards (cache miss → DB)", async () => {
    const { service, prisma, cache } = make();
    const res = await service.findAll();
    expect(res.total).toBe(1);
    expect(prisma.reward.findMany.mock.calls[0][0].where.deletedAt).toBeNull();
    expect(cache.set).toHaveBeenCalled();
  });

  it("returns the cached payload on a hit (no DB query)", async () => {
    const { service, prisma, cache } = make();
    cache.get.mockResolvedValueOnce({ data: [], total: 7, page: 1, limit: 20 });
    const res = await service.findAll();
    expect(res).toEqual({ data: [], total: 7, page: 1, limit: 20 });
    expect(prisma.reward.findMany).not.toHaveBeenCalled();
  });

  it("invalidates the cache + audits on create", async () => {
    const { service, cache, audit } = make();
    await service.create({ name: "x", type: "POINTS", pointsValue: 10 } as any);
    expect(cache.invalidate).toHaveBeenCalledWith("rewards:t1");
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ entity: "Reward", action: "CREATE" }),
    );
  });

  it("creates a reward", async () => {
    const { service, prisma } = make();
    await service.create({ name: "x", type: "POINTS", pointsValue: 10 } as any);
    expect(prisma.reward.create).toHaveBeenCalled();
  });

  it("updates with optimistic locking", async () => {
    const { service } = make();
    const res = await service.update("r1", { name: "new", version: 2 } as any);
    expect(res).toEqual(reward);
  });

  it("throws ConflictError on stale version", async () => {
    const { service, prisma } = make();
    prisma.reward.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.update("r1", { version: 1 } as any)).rejects.toBeInstanceOf(ConflictError);
  });

  it("404s when reward missing", async () => {
    const { service, prisma } = make();
    prisma.reward.findFirst.mockResolvedValue(null);
    await expect(service.update("x", { version: 0 } as any)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("soft-deletes", async () => {
    const { service, prisma } = make();
    await service.remove("r1");
    expect(prisma.reward.update).toHaveBeenCalledWith({
      where: { id: "r1" },
      data: { deletedAt: expect.any(Date) },
    });
  });
});
