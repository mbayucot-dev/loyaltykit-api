import { Logger } from "@nestjs/common";
import { Processor, WorkerHost, OnWorkerEvent, InjectQueue } from "@nestjs/bullmq";
import { Job, Queue } from "bullmq";
import { PrismaService } from "@/prisma/prisma.service";
import { EventsGateway } from "@/gateways/events.gateway";
import { DEAD_LETTER_QUEUE, OUTBOX_QUEUE, type OutboxJob } from "./outbox.constants";

/**
 * Consumes relayed outbox events: pushes a tenant-scoped activity event over WebSocket
 * and marks the event processed. Throwing makes BullMQ retry with backoff; processing is
 * idempotent (we no-op if already processed).
 *
 * Delivery guarantee: at-least-once. If the process crashes after `emitToTenant` but
 * before `processedAt` is written, the outbox relay re-claims the event after the lease
 * expires and delivers it again. The `deliveryId` (= OutboxEvent.id) in every emitted
 * payload lets WebSocket clients deduplicate retries without server-side state.
 *
 * Permanently failed events are moved to the dead-letter queue for inspection.
 */
@Processor(OUTBOX_QUEUE)
export class OutboxProcessor extends WorkerHost {
  private readonly logger = new Logger(OutboxProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: EventsGateway,
    @InjectQueue(DEAD_LETTER_QUEUE) private readonly dlq: Queue,
  ) {
    super();
  }

  // When retries are exhausted, move the job to the dead-letter queue.
  @OnWorkerEvent("failed")
  onFailed(job: Job<OutboxJob>, err: Error) {
    const exhausted = job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!exhausted) return;
    this.logger.error(
      `Outbox event ${job.data.id} (${job.data.eventType}) failed permanently after ${job.attemptsMade} attempts: ${err.message}`,
    );
    this.dlq
      .add(
        job.name,
        {
          ...job.data,
          _dlq: { originalQueue: OUTBOX_QUEUE, originalJobId: job.id, error: err.message },
        },
        { removeOnComplete: false, removeOnFail: false },
      )
      .catch((e: Error) => this.logger.warn(`Failed to enqueue DLQ job: ${e.message}`));
  }

  async process(job: Job<OutboxJob>): Promise<void> {
    const { id, tenantId, eventType, payload } = job.data;

    const event = await this.prisma.outboxEvent.findUnique({ where: { id } });
    if (!event || event.processedAt) return; // already handled — idempotent

    const channel = eventType === "REWARD_ISSUED" ? "reward:issued" : "tenant:activity";
    // Include `deliveryId` so WebSocket clients can deduplicate at-least-once redeliveries.
    this.gateway.emitToTenant(tenantId, channel, { eventType, payload, deliveryId: id });

    await this.prisma.outboxEvent.update({
      where: { id },
      data: { processedAt: new Date() },
    });
    this.logger.log(`Processed outbox event ${id} (${eventType})`);
  }
}
