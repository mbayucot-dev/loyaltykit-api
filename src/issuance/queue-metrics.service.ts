import { Injectable, Logger } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { InjectMetric } from "@willsoto/nestjs-prometheus";
import type { Gauge } from "prom-client";
import { DEAD_LETTER_QUEUE, ISSUANCE_QUEUE } from "./issuance.constants";

/**
 * Periodically records BullMQ queue depths as a Prometheus gauge.
 * Covers both the issuance queue and the dead-letter queue so Grafana/alerting can
 * detect backlog growth and DLQ accumulation without manual inspection.
 */
@Injectable()
export class QueueMetricsService {
  private readonly logger = new Logger(QueueMetricsService.name);

  constructor(
    @InjectQueue(ISSUANCE_QUEUE) private readonly issuanceQueue: Queue,
    @InjectQueue(DEAD_LETTER_QUEUE) private readonly dlqQueue: Queue,
    @InjectMetric("bullmq_queue_depth") private readonly queueDepth: Gauge<string>,
  ) {}

  @Interval(30_000)
  async collect(): Promise<void> {
    try {
      await Promise.all([
        this.recordQueue(this.issuanceQueue, ISSUANCE_QUEUE),
        this.recordQueue(this.dlqQueue, DEAD_LETTER_QUEUE),
      ]);
    } catch (e) {
      // Best-effort: metric collection failures must never surface as a request error.
      this.logger.warn(`Queue metrics collection failed: ${e}`);
    }
  }

  private async recordQueue(queue: Queue, name: string): Promise<void> {
    const counts = await queue.getJobCounts("waiting", "active", "failed", "delayed", "paused");
    for (const [state, count] of Object.entries(counts)) {
      this.queueDepth.set({ queue: name, state }, count as number);
    }
  }
}
