import { Logger } from "@nestjs/common";
import { Processor, WorkerHost } from "@nestjs/bullmq";
import { Job } from "bullmq";
import { PrismaService } from "@/prisma/prisma.service";
import { EventsGateway } from "@/gateways/events.gateway";
import { OUTBOX_QUEUE, type OutboxJob } from "./outbox.constants";

/**
 * Consumes relayed outbox events: pushes a tenant-scoped activity event over WebSocket
 * and marks the event processed. Throwing makes BullMQ retry with backoff; processing is
 * idempotent (we no-op if already processed).
 */
@Processor(OUTBOX_QUEUE)
export class OutboxProcessor extends WorkerHost {
  private readonly logger = new Logger(OutboxProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly gateway: EventsGateway,
  ) {
    super();
  }

  async process(job: Job<OutboxJob>): Promise<void> {
    const { id, tenantId, eventType, payload } = job.data;

    const event = await this.prisma.outboxEvent.findUnique({ where: { id } });
    if (!event || event.processedAt) return; // already handled — idempotent

    // Push a tenant-scoped real-time event (event name mirrors the domain event).
    const channel = eventType === "REWARD_ISSUED" ? "reward:issued" : "tenant:activity";
    this.gateway.emitToTenant(tenantId, channel, { eventType, payload });

    await this.prisma.outboxEvent.update({
      where: { id },
      data: { processedAt: new Date() },
    });
    this.logger.log(`Processed outbox event ${id} (${eventType})`);
  }
}
