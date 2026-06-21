import { IssuanceProcessor } from "./issuance.processor";
import { ISSUE_CAMPAIGN, ISSUE_BATCH, ISSUANCE_QUEUE } from "./issuance.constants";

const planJob: any = { name: ISSUE_CAMPAIGN, data: { campaignId: "c1", tenantId: "t1" } };
const batchJob = (memberIds: string[], period = "once"): any => ({
  name: ISSUE_BATCH,
  data: { campaignId: "c1", tenantId: "t1", period, memberIds },
});

function campaignWith(overrides: any = {}) {
  return {
    id: "c1",
    tenantId: "t1",
    status: "ACTIVE",
    frequency: "ONCE",
    minAge: null,
    maxAge: null,
    birthMonth: null,
    startsAt: new Date("2000-01-01"),
    endsAt: new Date("2999-12-31"),
    rewards: [{ reward: { id: "r1", type: "POINTS", pointsValue: 100, deletedAt: null } }],
    ...overrides,
  };
}

function make(
  campaign: any,
  pages: any[][] = [[{ id: "m1" }, { id: "m2" }]],
  existingKeys: string[] = [],
) {
  let call = 0;
  const prisma: any = {
    campaign: { findFirst: jest.fn().mockResolvedValue(campaign) },
    member: {
      findMany: jest.fn().mockImplementation(() => Promise.resolve(pages[call++] ?? [])),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    rewardTransaction: {
      findMany: jest
        .fn()
        .mockResolvedValue(existingKeys.map((idempotencyKey) => ({ idempotencyKey }))),
      // Returns the actually-inserted rows (mirrors Prisma's createManyAndReturn behaviour).
      createManyAndReturn: jest.fn().mockImplementation(({ data }: any) =>
        Promise.resolve(
          data.map((r: any) => ({
            memberId: r.memberId,
            type: r.type,
            pointsAwarded: r.pointsAwarded,
          })),
        ),
      ),
    },
    outboxEvent: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn((cb: any) => cb(prisma)),
  };
  const tenant: any = {
    runAsTenant: (_id: string, fn: () => any) => fn(),
    withTenantTx: (_p: any, fn: (tx: any) => any) => fn(prisma),
  };
  // Real single-writer behaviour: applies the grouped deltas via updateMany (what the
  // processor used to do inline). Lets the existing batching assertions stand unchanged.
  const loyalty: any = {
    applyPointsDeltas: async (tx: any, membersByDelta: Map<number, string[]>) => {
      for (const [delta, ids] of membersByDelta) {
        await tx.member.updateMany({
          where: { id: { in: ids } },
          data: { pointsBalance: { increment: delta } },
        });
      }
    },
  };
  const queue: any = { add: jest.fn().mockResolvedValue(undefined) };
  const dlq: any = { add: jest.fn().mockResolvedValue(undefined) };
  const counter: any = { inc: jest.fn() };
  const histogram: any = { startTimer: jest.fn().mockReturnValue(jest.fn()) };
  return {
    processor: new IssuanceProcessor(
      prisma,
      tenant,
      loyalty,
      queue,
      dlq,
      counter,
      counter,
      histogram,
    ),
    prisma,
    queue,
  };
}

describe("IssuanceProcessor — planner (ISSUE_CAMPAIGN)", () => {
  it("enqueues one ISSUE_BATCH per page with deterministic jobIds and issues nothing itself", async () => {
    // Two full pages then a short one → 3 batches.
    const page1 = Array.from({ length: 500 }, (_, i) => ({ id: `a${i}` }));
    const page2 = Array.from({ length: 500 }, (_, i) => ({ id: `b${i}` }));
    const { processor, prisma, queue } = make(campaignWith({ frequency: "ONCE" }), [
      page1,
      page2,
      [{ id: "c0" }],
    ]);

    const pages = await processor.process(planJob);

    expect(pages).toBe(3);
    expect(queue.add).toHaveBeenCalledTimes(3);
    // deterministic jobIds: c1_once_b0, _b1, _b2 (no ':')
    expect(queue.add.mock.calls.map((c: any[]) => c[2].jobId)).toEqual([
      "c1_once_b0",
      "c1_once_b1",
      "c1_once_b2",
    ]);
    // first batch carries the right name + payload (campaignId, tenantId, period, memberIds)
    expect(queue.add.mock.calls[0][0]).toBe(ISSUE_BATCH);
    expect(queue.add.mock.calls[0][1]).toMatchObject({
      campaignId: "c1",
      tenantId: "t1",
      period: "once",
    });
    expect(queue.add.mock.calls[0][1].memberIds).toHaveLength(500);
    // planner does NO issuance
    expect(prisma.rewardTransaction.createManyAndReturn).not.toHaveBeenCalled();
    expect(prisma.outboxEvent.create).not.toHaveBeenCalled();
  });

  it("uses the period bucket in the jobId for non-ONCE campaigns", async () => {
    jest.useFakeTimers().setSystemTime(new Date("2026-06-10T00:00:00Z"));
    const { processor, queue } = make(campaignWith({ frequency: "MONTHLY" }), [[{ id: "m1" }]]);
    await processor.process(planJob);
    expect(queue.add.mock.calls[0][2].jobId).toBe("c1_2026-06_b0");
    jest.useRealTimers();
  });

  it("plans nothing for a campaign that is not ACTIVE", async () => {
    const { processor, prisma, queue } = make(campaignWith({ status: "PAUSED" }));
    expect(await processor.process(planJob)).toBe(0);
    expect(prisma.member.findMany).not.toHaveBeenCalled();
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("plans nothing for a campaign outside its window", async () => {
    const { processor, queue } = make(campaignWith({ endsAt: new Date("2000-12-31") }));
    expect(await processor.process(planJob)).toBe(0);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("returns 0 when the campaign no longer exists", async () => {
    const { processor, queue } = make(null);
    expect(await processor.process(planJob)).toBe(0);
    expect(queue.add).not.toHaveBeenCalled();
  });
});

describe("IssuanceProcessor — batch worker (ISSUE_BATCH)", () => {
  it("batch-inserts rewards, increments points once per delta, emits one event for the batch", async () => {
    const { processor, prisma } = make(campaignWith());
    const issued = await processor.process(batchJob(["m1", "m2"]));

    expect(issued).toBe(2); // 2 members × 1 reward
    // single batched insert, not one-per-member
    expect(prisma.rewardTransaction.createManyAndReturn).toHaveBeenCalledTimes(1);
    expect(prisma.rewardTransaction.createManyAndReturn.mock.calls[0][0].data).toHaveLength(2);
    // both members share the same 100-point delta → one updateMany
    expect(prisma.member.updateMany).toHaveBeenCalledTimes(1);
    expect(prisma.member.updateMany.mock.calls[0][0].data).toEqual({
      pointsBalance: { increment: 100 },
    });
    // one outbox event per batch, carrying this batch's issued count
    expect(prisma.outboxEvent.create).toHaveBeenCalledTimes(1);
    expect(prisma.outboxEvent.create.mock.calls[0][0].data.payload).toEqual({
      campaignId: "c1",
      issued: 2,
    });
  });

  it("is idempotent — a re-run where all candidates already exist writes nothing", async () => {
    const existing = ["c1:m1:r1:once", "c1:m2:r1:once"];
    const { processor, prisma } = make(campaignWith(), [[{ id: "m1" }, { id: "m2" }]], existing);
    expect(await processor.process(batchJob(["m1", "m2"]))).toBe(0);
    expect(prisma.rewardTransaction.createManyAndReturn).not.toHaveBeenCalled();
    expect(prisma.outboxEvent.create).not.toHaveBeenCalled();
  });

  it("issues only the fresh members on a partial re-run", async () => {
    const { processor, prisma } = make(campaignWith(), [[]], ["c1:m1:r1:once"]);
    expect(await processor.process(batchJob(["m1", "m2"]))).toBe(1); // m1 already issued, m2 fresh
    expect(prisma.rewardTransaction.createManyAndReturn.mock.calls[0][0].data).toHaveLength(1);
    expect(prisma.outboxEvent.create.mock.calls[0][0].data.payload).toEqual({
      campaignId: "c1",
      issued: 1,
    });
  });

  it("returns 0 when the campaign no longer exists", async () => {
    const { processor, prisma } = make(null);
    expect(await processor.process(batchJob(["m1"]))).toBe(0);
    expect(prisma.rewardTransaction.findMany).not.toHaveBeenCalled();
  });

  it("returns 0 when the batch has no members", async () => {
    const { processor, prisma } = make(campaignWith());
    expect(await processor.process(batchJob([]))).toBe(0);
    expect(prisma.rewardTransaction.findMany).not.toHaveBeenCalled();
  });
});

describe("IssuanceProcessor — DLQ", () => {
  it("dead-letters (counts) a job and enqueues to DLQ only once retries are exhausted", () => {
    const counter: any = { inc: jest.fn() };
    const dlqAdd = jest.fn().mockResolvedValue(undefined);
    const dlq: any = { add: dlqAdd };
    const histogram: any = { startTimer: jest.fn().mockReturnValue(jest.fn()) };
    const proc: any = new IssuanceProcessor(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      dlq,
      counter,
      counter,
      histogram,
    );

    // Mid-retry: not exhausted yet.
    proc.onFailed(
      {
        id: "1",
        name: ISSUE_BATCH,
        data: { campaignId: "c1" },
        attemptsMade: 1,
        opts: { attempts: 3 },
      } as any,
      new Error("x"),
    );
    expect(counter.inc).not.toHaveBeenCalled();
    expect(dlqAdd).not.toHaveBeenCalled();

    // Exhausted → counted + DLQ enqueue.
    proc.onFailed(
      {
        id: "1",
        name: ISSUE_BATCH,
        data: { campaignId: "c1" },
        attemptsMade: 3,
        opts: { attempts: 3 },
      } as any,
      new Error("x"),
    );
    expect(counter.inc).toHaveBeenCalledTimes(1);
    expect(dlqAdd).toHaveBeenCalledTimes(1);
    const [, dlqData] = dlqAdd.mock.calls[0];
    expect(dlqData._dlq?.originalQueue).toBe(ISSUANCE_QUEUE);
  });
});
