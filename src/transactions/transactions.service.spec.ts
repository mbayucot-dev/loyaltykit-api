import { TransactionsService } from "./transactions.service";

function make() {
  const prisma: any = {
    rewardTransaction: {
      findMany: jest.fn().mockResolvedValue([{ id: "tx1" }]),
      count: jest.fn().mockResolvedValue(1),
    },
    $transaction: jest.fn((arg: any) => Promise.all(arg)),
  };
  const tenant: any = { require: () => ({ tenantId: "t1", userId: "u1", role: "ADMIN" }) };
  return { service: new TransactionsService(prisma, tenant), prisma };
}

describe("TransactionsService", () => {
  it("lists issued rewards scoped to the tenant", async () => {
    const { service, prisma } = make();
    const res = await service.findAll();
    expect(res.total).toBe(1);
    expect(prisma.rewardTransaction.findMany.mock.calls[0][0].where.tenantId).toBe("t1");
  });

  it("filters by campaign and member when provided", async () => {
    const { service, prisma } = make();
    await service.findAll(1, 20, { campaignId: "c1", memberId: "m1" });
    const where = prisma.rewardTransaction.findMany.mock.calls[0][0].where;
    expect(where.campaignId).toBe("c1");
    expect(where.memberId).toBe("m1");
  });

  it("filters by type and searches across relations", async () => {
    const { service, prisma } = make();
    await service.findAll(1, 20, { type: "VOUCHER", search: "alice" });
    const where = prisma.rewardTransaction.findMany.mock.calls[0][0].where;
    expect(where.type).toBe("VOUCHER");
    expect(Array.isArray(where.OR)).toBe(true);
  });
});
