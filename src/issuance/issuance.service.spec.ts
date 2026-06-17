import { IssuanceService } from "./issuance.service";

function make(activeCampaigns: any[] = []) {
  const prisma: any = {
    tenant: { findMany: jest.fn().mockResolvedValue([{ id: "t1" }]) },
    campaign: { findMany: jest.fn().mockResolvedValue(activeCampaigns) },
  };
  const tenant: any = { runAsTenant: (_id: string, fn: () => any) => fn() };
  const queue: any = { add: jest.fn().mockResolvedValue(undefined) };
  return { service: new IssuanceService(prisma, tenant, queue), prisma, queue };
}

describe("IssuanceService", () => {
  it("enqueues one planner job per active in-window campaign", async () => {
    const { service, queue } = make([
      { id: "c1", tenantId: "t1" },
      { id: "c2", tenantId: "t1" },
    ]);
    const count = await service.scheduleDaily();
    expect(count).toBe(2);
    expect(queue.add).toHaveBeenCalledTimes(2);
  });

  it("does nothing when no campaigns are active", async () => {
    const { service, queue } = make([]);
    expect(await service.scheduleDaily()).toBe(0);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("enqueueCampaign adds the issue-campaign planner job (the worker fans out batches)", async () => {
    const { service, queue } = make();
    await service.enqueueCampaign("c1", "t1");
    expect(queue.add).toHaveBeenCalledWith(
      "issue-campaign",
      { campaignId: "c1", tenantId: "t1" },
      expect.objectContaining({ attempts: 3 }),
    );
  });
});
