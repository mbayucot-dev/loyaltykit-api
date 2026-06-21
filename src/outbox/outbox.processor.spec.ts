import { OutboxProcessor } from "./outbox.processor";

const job: any = {
  data: { id: "e1", tenantId: "t1", eventType: "REWARD_ISSUED", payload: { a: 1 } },
};

const dlq: any = { add: jest.fn().mockResolvedValue(undefined) };

function make(stored: any) {
  const prisma: any = {
    outboxEvent: {
      findUnique: jest.fn().mockResolvedValue(stored),
      update: jest.fn().mockResolvedValue({}),
    },
  };
  const gateway: any = { emitToTenant: jest.fn() };
  return { processor: new OutboxProcessor(prisma, gateway, dlq), prisma, gateway };
}

describe("OutboxProcessor", () => {
  it("emits a tenant activity event (with deliveryId) and marks the event processed", async () => {
    const { processor, prisma, gateway } = make({ id: "e1", processedAt: null });
    await processor.process(job);
    // deliveryId lets WebSocket clients deduplicate at-least-once redeliveries.
    expect(gateway.emitToTenant).toHaveBeenCalledWith("t1", "reward:issued", {
      eventType: "REWARD_ISSUED",
      payload: { a: 1 },
      deliveryId: "e1",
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

  it("moves the job to the dead-letter queue when retries are exhausted", () => {
    const dlqAdd = jest.fn().mockResolvedValue(undefined);
    const localDlq: any = { add: dlqAdd };
    const proc = new OutboxProcessor({} as any, {} as any, localDlq);
    // Not yet exhausted — still has attempts left.
    proc.onFailed(
      {
        id: "j1",
        name: "REWARD_ISSUED",
        data: job.data,
        attemptsMade: 2,
        opts: { attempts: 5 },
      } as any,
      new Error("timeout"),
    );
    expect(dlqAdd).not.toHaveBeenCalled();
    // Exhausted — moves to DLQ.
    proc.onFailed(
      {
        id: "j1",
        name: "REWARD_ISSUED",
        data: job.data,
        attemptsMade: 5,
        opts: { attempts: 5 },
      } as any,
      new Error("timeout"),
    );
    expect(dlqAdd).toHaveBeenCalledTimes(1);
    const [, dlqData] = dlqAdd.mock.calls[0];
    expect(dlqData._dlq?.error).toBe("timeout");
    expect(dlqData._dlq?.originalJobId).toBe("j1");
  });
});
