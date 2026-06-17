import { OutboxRelay } from "./outbox-relay.service";

const event = { id: "e1", tenantId: "t1", eventType: "REWARD_ISSUED", payload: { a: 1 } };

function make(candidates: any[] = [], claimCount = 1) {
  const prisma: any = {
    outboxEvent: {
      findMany: jest.fn().mockResolvedValue(candidates),
      updateMany: jest.fn().mockResolvedValue({ count: claimCount }),
    },
  };
  const queue: any = { add: jest.fn().mockResolvedValue(undefined) };
  return { relay: new OutboxRelay(prisma, queue), prisma, queue };
}

describe("OutboxRelay", () => {
  it("returns 0 when there is nothing to relay", async () => {
    const { relay, queue } = make([]);
    expect(await relay.drain()).toBe(0);
    expect(queue.add).not.toHaveBeenCalled();
  });

  it("claims and enqueues each pending event with the event id as job id", async () => {
    const { relay, queue } = make([event]);
    const count = await relay.drain();
    expect(count).toBe(1);
    expect(queue.add).toHaveBeenCalledWith(
      "REWARD_ISSUED",
      expect.objectContaining({ id: "e1", tenantId: "t1" }),
      expect.objectContaining({ jobId: "e1", attempts: 5 }),
    );
  });

  it("skips events it loses the claim race on", async () => {
    const { relay, queue } = make([event], 0); // updateMany claims nothing
    expect(await relay.drain()).toBe(0);
    expect(queue.add).not.toHaveBeenCalled();
  });
});
