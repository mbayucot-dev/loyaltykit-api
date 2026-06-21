import { LoyaltyService } from "./loyalty.service";

function make(opts: { members?: any[]; sums?: any[] } = {}) {
  const prisma: any = {
    tenant: { findMany: jest.fn().mockResolvedValue([{ id: "t1" }]) },
    member: { findMany: jest.fn().mockResolvedValue(opts.members ?? []) },
    rewardTransaction: { groupBy: jest.fn().mockResolvedValue(opts.sums ?? []) },
  };
  const tenant: any = { runAsTenant: (_id: string, fn: () => any) => fn() };
  const drift: any = { inc: jest.fn() };
  return { service: new LoyaltyService(prisma, tenant, drift), prisma, drift };
}

describe("LoyaltyService", () => {
  describe("applyPointsDeltas", () => {
    it("increments via one updateMany per distinct delta (grouped, not per-member)", async () => {
      const { service } = make();
      const tx: any = { member: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) } };
      const membersByDelta = new Map<number, string[]>([
        [100, ["m1", "m2"]],
        [50, ["m3"]],
      ]);
      await service.applyPointsDeltas(tx, membersByDelta);

      expect(tx.member.updateMany).toHaveBeenCalledTimes(2);
      expect(tx.member.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["m1", "m2"] } },
        data: { pointsBalance: { increment: 100 } },
      });
      expect(tx.member.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ["m3"] } },
        data: { pointsBalance: { increment: 50 } },
      });
    });

    it("is a no-op for an empty delta map", async () => {
      const { service } = make();
      const tx: any = { member: { updateMany: jest.fn() } };
      await service.applyPointsDeltas(tx, new Map());
      expect(tx.member.updateMany).not.toHaveBeenCalled();
    });
  });

  describe("reconcile", () => {
    it("returns 0 and never touches the counter when balances match the ledger", async () => {
      const { service, drift } = make({
        members: [
          { id: "m1", pointsBalance: 100 },
          { id: "m2", pointsBalance: 0 }, // no transactions → expected 0
        ],
        sums: [{ memberId: "m1", _sum: { pointsAwarded: 100 } }],
      });
      expect(await service.reconcile()).toBe(0);
      expect(drift.inc).not.toHaveBeenCalled();
    });

    it("counts + returns drift when a balance diverges from the ledger", async () => {
      const { service, drift } = make({
        members: [
          { id: "m1", pointsBalance: 999 }, // ledger says 100 → drift
          { id: "m2", pointsBalance: 50 }, // matches
        ],
        sums: [
          { memberId: "m1", _sum: { pointsAwarded: 100 } },
          { memberId: "m2", _sum: { pointsAwarded: 50 } },
        ],
      });
      expect(await service.reconcile()).toBe(1);
      expect(drift.inc).toHaveBeenCalledTimes(1);
    });

    it("skips the ledger query for a tenant with no members", async () => {
      const { service, prisma } = make({ members: [] });
      expect(await service.reconcile()).toBe(0);
      expect(prisma.rewardTransaction.groupBy).not.toHaveBeenCalled();
    });

    it("reconcileDaily delegates to reconcile", async () => {
      const { service } = make();
      const spy = jest.spyOn(service, "reconcile").mockResolvedValue(0);
      await service.reconcileDaily();
      expect(spy).toHaveBeenCalled();
    });
  });
});
