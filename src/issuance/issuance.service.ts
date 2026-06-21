import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { InjectQueue } from "@nestjs/bullmq";
import { Queue } from "bullmq";
import { CampaignStatus } from "@/generated/prisma/client";
import { PrismaService } from "@/prisma/prisma.service";
import { TenantService } from "@/common/cls/tenant.service";
import { ISSUANCE_QUEUE, ISSUE_CAMPAIGN, type IssueCampaignJob } from "./issuance.constants";

/**
 * Drives reward issuance. A daily cron scans every tenant's ACTIVE, in-window campaigns and
 * enqueues one planner job per campaign; the planner fans out per-page batch workers (see
 * IssuanceProcessor). `enqueueCampaign` is also called by the "run now" endpoint.
 */
@Injectable()
export class IssuanceService {
  private readonly logger = new Logger(IssuanceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantService,
    @InjectQueue(ISSUANCE_QUEUE) private readonly queue: Queue,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_2AM)
  async scheduleDaily(): Promise<number> {
    const now = new Date();
    // Tenant has no RLS, so list tenants then scan each one's campaigns in its own RLS context.
    const tenants = await this.prisma.tenant.findMany({
      where: { deletedAt: null },
      select: { id: true },
    });

    let scheduled = 0;
    for (const t of tenants) {
      await this.tenant.runAsTenant(t.id, async () => {
        const campaigns = await this.prisma.campaign.findMany({
          where: { status: CampaignStatus.ACTIVE, startsAt: { lte: now }, endsAt: { gte: now } },
          select: { id: true, tenantId: true },
        });
        for (const c of campaigns) await this.enqueueCampaign(c.id, c.tenantId);
        scheduled += campaigns.length;
      });
    }

    if (scheduled) this.logger.log(`Scheduled issuance for ${scheduled} active campaign(s)`);
    return scheduled;
  }

  async enqueueCampaign(campaignId: string, tenantId: string): Promise<void> {
    const job: IssueCampaignJob = { campaignId, tenantId };
    // Enqueues the planner (ISSUE_CAMPAIGN). The per-day jobId dedupes concurrent planner runs
    // of the same campaign (cron + "run now"); a later run is safe anyway (batch writes are idempotent).
    const day = new Date().toISOString().slice(0, 10);
    await this.queue.add(ISSUE_CAMPAIGN, job, {
      jobId: `${campaignId}_${day}`, // BullMQ disallows ':' in custom job ids
      attempts: 3,
      backoff: { type: "exponential", delay: 2_000 },
      removeOnComplete: true,
      removeOnFail: 100,
    });
  }
}
