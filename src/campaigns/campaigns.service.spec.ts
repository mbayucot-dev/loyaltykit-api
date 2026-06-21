import { CampaignStatus, Prisma } from "@/generated/prisma/client";
import { CampaignsService } from "./campaigns.service";
import {
  ConflictError,
  NotFoundError,
  TransitionError,
  ValidationError,
} from "@/common/errors/domain.error";

const campaign = {
  id: "c1",
  tenantId: "t1",
  status: CampaignStatus.DRAFT,
  version: 0,
  frequency: "ONCE",
  minAge: null,
  maxAge: null,
  birthMonth: 6,
  startsAt: new Date("2026-01-01"),
  endsAt: new Date("2026-12-31"),
};

function make() {
  const prisma: any = {
    campaign: {
      findMany: jest.fn().mockResolvedValue([campaign]),
      count: jest.fn().mockResolvedValue(1),
      findFirst: jest.fn().mockResolvedValue(campaign),
      findUnique: jest.fn().mockResolvedValue(campaign),
      create: jest.fn().mockResolvedValue(campaign),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      delete: jest.fn().mockResolvedValue(campaign),
    },
    campaignReward: {
      deleteMany: jest.fn().mockResolvedValue({}),
      createMany: jest.fn().mockResolvedValue({}),
    },
    reward: { count: jest.fn().mockResolvedValue(1) },
    member: {
      count: jest.fn().mockResolvedValue(3),
      findMany: jest.fn().mockResolvedValue([{ id: "m1" }]),
    },
    $transaction: jest.fn((arg: any) => (Array.isArray(arg) ? Promise.all(arg) : arg(prisma))),
  };
  const tenant: any = {
    require: () => ({ tenantId: "t1", userId: "u1", role: "ADMIN" }),
    withTenantTx: (_p: any, fn: (tx: any) => any) => fn(prisma),
  };
  const audit: any = { record: jest.fn().mockResolvedValue(undefined) };
  return { service: new CampaignsService(prisma, tenant, audit), prisma, audit };
}

describe("CampaignsService", () => {
  it("lists campaigns with rewards", async () => {
    const { service } = make();
    expect((await service.findAll()).total).toBe(1);
  });

  it("404s an unknown campaign", async () => {
    const { service, prisma } = make();
    prisma.campaign.findFirst.mockResolvedValue(null);
    await expect(service.findOne("x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("creates a campaign after validating rewards exist", async () => {
    const { service, prisma } = make();
    await service.create({
      name: "C",
      frequency: "ONCE",
      startsAt: new Date(),
      endsAt: new Date(),
      rewardIds: ["r1"],
    } as any);
    expect(prisma.campaign.create).toHaveBeenCalled();
  });

  it("rejects creation when a reward is missing", async () => {
    const { service, prisma } = make();
    prisma.reward.count.mockResolvedValue(0); // none of the requested rewards exist
    await expect(
      service.create({
        name: "C",
        frequency: "ONCE",
        startsAt: new Date(),
        endsAt: new Date(),
        rewardIds: ["r1"],
      } as any),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("updates with optimistic lock and relinks rewards", async () => {
    const { service, prisma } = make();
    await service.update("c1", { version: 0, rewardIds: ["r1"] } as any);
    expect(prisma.campaignReward.deleteMany).toHaveBeenCalled();
    expect(prisma.campaignReward.createMany).toHaveBeenCalled();
  });

  it("throws ConflictError on stale version", async () => {
    const { service, prisma } = make();
    prisma.campaign.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.update("c1", { version: 9 } as any)).rejects.toBeInstanceOf(ConflictError);
  });

  it("transitions status via the state machine", async () => {
    const { service } = make();
    await service.updateStatus("c1", CampaignStatus.ACTIVE, 0);
  });

  it("rejects an illegal status transition", async () => {
    const { service } = make();
    await expect(service.updateStatus("c1", CampaignStatus.ENDED, 0)).rejects.toBeInstanceOf(
      TransitionError,
    );
  });

  it("previews the audience (count + sample)", async () => {
    const { service } = make();
    const res = await service.previewAudience({ birthMonth: 6 });
    expect(res.count).toBe(3);
    expect(res.sample).toHaveLength(1);
  });

  it("deletes a campaign", async () => {
    const { service, prisma } = make();
    await service.remove("c1");
    expect(prisma.campaign.delete).toHaveBeenCalled();
  });

  it("refuses to delete a campaign with issued rewards (ledger immutable)", async () => {
    const { service, prisma } = make();
    prisma.campaign.delete.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError("fk", { code: "P2003", clientVersion: "5" }),
    );
    await expect(service.remove("c1")).rejects.toBeInstanceOf(ConflictError);
  });
});
