import { OutboxProcessor } from "./outbox.processor";

const job: any = {
  data: { id: "e1", tenantId: "t1", eventType: "REWARD_ISSUED", payload: { a: 1 } },
};

function make(stored: any) {
  const prisma: any = {
    outboxEvent: {
      findUnique: jest.fn().mockResolvedValue(stored),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const gateway: any = { emitToTenant: jest.fn() };
  return { processor: new OutboxProcessor(prisma, gateway), prisma, gateway };
}

describe("OutboxProcessor", () => {
  it("emits a tenant activity event and marks the event processed", async () => {
    const { processor, prisma, gateway } = make({ id: "e1", processedAt: null });
    await processor.process(job);
    expect(gateway.emitToTenant).toHaveBeenCalledWith("t1", "reward:issued", {
      eventType: "REWARD_ISSUED",
      payload: { a: 1 },
    });
    expect(prisma.outboxEvent.update).toHaveBeenCalledWith({
      where: { id: "e1" },
      data: { processedAt: expect.any(Date) },
    });
  });

  it("is idempotent — no-ops when already processed", async () => {
    const { processor, prisma, gateway } = make({ id: "e1", processedAt: new Date() });
    await processor.process(job);
    expect(gateway.emitToTenant).not.toHaveBeenCalled();
    expect(prisma.outboxEvent.update).not.toHaveBeenCalled();
  });

  it("no-ops when the event no longer exists", async () => {
    const { processor, gateway } = make(null);
    await processor.process(job);
    expect(gateway.emitToTenant).not.toHaveBeenCalled();
  });
});
