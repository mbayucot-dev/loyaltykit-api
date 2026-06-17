import { Injectable, Logger } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { PrismaService } from "@/prisma/prisma.service";
import { CLAIM_LEASE_MS, OUTBOX_QUEUE, RELAY_BATCH_SIZE, type OutboxJob } from "./outbox.constants";

/**
 * Transactional-outbox relay. Status changes write an OutboxEvent in the same DB
 * transaction as the domain write, so the event can never be lost. This poller
 * claims unprocessed events (a lease via `claimedAt` survives crashes) and hands
 * them to a BullMQ queue for durable, retryable processing.
 */
@Injectable()
export class OutboxRelay {
  private readonly logger = new Logger(OutboxRelay.name);

  constructor(
    private readonly prisma: PrismaService,
    @InjectQueue(OUTBOX_QUEUE) private readonly queue: Queue,
  ) {}

  @Interval(5_000)
  async drain(): Promise<number> {
    const leaseFloor = new Date(Date.now() - CLAIM_LEASE_MS);

    const candidates = await this.prisma.outboxEvent.findMany({
      where: {
        processedAt: null,
        OR: [{ claimedAt: null }, { claimedAt: { lt: leaseFloor } }],
      },
      orderBy: { createdAt: "asc" },
      take: RELAY_BATCH_SIZE,
    });

    let enqueued = 0;
    for (const event of candidates) {
      // Atomically claim: the WHERE guard means only one relay instance wins.
      const claim = await this.prisma.outboxEvent.updateMany({
        where: {
          id: event.id,
          processedAt: null,
          OR: [{ claimedAt: null }, { claimedAt: { lt: leaseFloor } }],
        },
        data: { claimedAt: new Date(), attempts: { increment: 1 } },
      });
      if (claim.count !== 1) continue; // lost the race to another instance

      const job: OutboxJob = {
        id: event.id,
        tenantId: event.tenantId,
        eventType: event.eventType,
        payload: event.payload,
      };
      // jobId = event id makes the enqueue idempotent within the queue's retention window.
      await this.queue.add(event.eventType, job, {
        jobId: event.id,
        attempts: 5,
        backoff: { type: "exponential", delay: 1_000 },
        removeOnComplete: true,
        removeOnFail: 100,
      });
      enqueued += 1;
    }

    if (enqueued > 0) this.logger.log(`Relayed ${enqueued} outbox event(s) to the queue`);
    return enqueued;
  }
}
