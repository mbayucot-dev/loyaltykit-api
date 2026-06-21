import { Logger } from "@nestjs/common";
import { Processor, WorkerHost, OnWorkerEvent, InjectQueue } from "@nestjs/bullmq";
import { Job, Queue } from "bullmq";
import { randomBytes } from "node:crypto";
import { InjectMetric } from "@willsoto/nestjs-prometheus";
import type { Counter, Histogram } from "prom-client";
import { CampaignStatus, Prisma, RewardType } from "@/generated/prisma/client";
import { PrismaService } from "@/prisma/prisma.service";
import { TenantService } from "@/common/cls/tenant.service";
import { LoyaltyService } from "@/loyalty/loyalty.service";
import { audienceWhere } from "@/campaigns/audience";
import { refCode, REF_PREFIX } from "@/common/ref-code";
import {
  BATCH_CONCURRENCY,
  BATCH_RATE_LIMIT,
  DEAD_LETTER_QUEUE,
  ISSUANCE_QUEUE,
  ISSUE_BATCH,
  ISSUE_PAGE_SIZE,
  batchJobId,
  idempotencyKey,
  periodKey,
  type IssueCampaignJob,
  type IssueBatchJob,
} from "./issuance.constants";

type RewardRow = {
  id: string;
  type: RewardType;
  pointsValue: number | null;
  deletedAt: Date | null;
};
type AnyJob = IssueCampaignJob | IssueBatchJob;

/**
 * One queue, two job kinds. ISSUE_CAMPAIGN is the *planner*: it validates the campaign and
 * fans out one ISSUE_BATCH per member page — it issues nothing itself. ISSUE_BATCH is the
 * *worker*: it issues one bounded page inside the tenant tx.
 *
 * Fairness is interleaving-based, not strict: many small batches share one FIFO queue under
 * bounded worker concurrency, so no campaign hogs a worker and a whale tenant can't
 * head-of-line-block others. It's not weighted — more batches still means more worker time.
 *
 * Rate limiter (BATCH_RATE_LIMIT): caps how fast this worker drains the queue so a sudden
 * burst of campaign batches can't saturate the DB connection pool.
 */
@Processor(ISSUANCE_QUEUE, { concurrency: BATCH_CONCURRENCY, limiter: BATCH_RATE_LIMIT })
export class IssuanceProcessor extends WorkerHost {
  private readonly logger = new Logger(IssuanceProcessor.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantService,
    private readonly loyalty: LoyaltyService,
    @InjectQueue(ISSUANCE_QUEUE) private readonly queue: Queue,
    @InjectQueue(DEAD_LETTER_QUEUE) private readonly dlq: Queue,
    @InjectMetric("rewards_issued_total") private readonly rewardsIssued: Counter<string>,
    @InjectMetric("issuance_jobs_failed_total") private readonly jobsFailed: Counter<string>,
    @InjectMetric("issuance_batch_duration_seconds")
    private readonly batchDuration: Histogram<string>,
  ) {
    super();
  }

  // Dead-letter + alert: count only once retries are exhausted. Move the job to the
  // dead-letter queue for operational inspection and potential replay.
  @OnWorkerEvent("failed")
  onFailed(job: Job<AnyJob>, err: Error) {
    const exhausted = job.attemptsMade >= (job.opts.attempts ?? 1);
    if (!exhausted) return;
    this.jobsFailed.inc();
    this.logger.error(
      `DLQ: issuance job ${job.id} (${job.name}, campaign ${job.data.campaignId}) failed permanently after ${job.attemptsMade} attempts: ${err.message}`,
    );
    // Move to dead-letter queue for inspection. Fire-and-forget: DLQ enqueue failure must
    // not mask the original error or block the worker event loop.
    this.dlq
      .add(
        job.name,
        {
          ...job.data,
          _dlq: { originalQueue: ISSUANCE_QUEUE, originalJobId: job.id, error: err.message },
        },
        { removeOnComplete: false, removeOnFail: false },
      )
      .catch((e: Error) => this.logger.warn(`Failed to enqueue DLQ job: ${e.message}`));
  }

  // Run within a CLS tenant scope so RLS policies are satisfied for this job's tenant.
  async process(job: Job<AnyJob>): Promise<number> {
    const end = this.batchDuration.startTimer();
    try {
      return await this.tenant.runAsTenant(job.data.tenantId, () =>
        job.name === ISSUE_BATCH
          ? this.runBatch(job.data as IssueBatchJob)
          : this.plan(job.data as IssueCampaignJob),
      );
    } finally {
      end();
    }
  }

  // Planner: validate the campaign, then keyset-page member IDs and enqueue one ISSUE_BATCH per
  // page. Returns the number of batches enqueued (not rewards — the planner issues nothing).
  private async plan({ campaignId, tenantId }: IssueCampaignJob): Promise<number> {
    const campaign = await this.prisma.campaign.findFirst({ where: { id: campaignId, tenantId } });
    if (!campaign || campaign.status !== CampaignStatus.ACTIVE) return 0;

    const now = new Date();
    if (now < campaign.startsAt || now > campaign.endsAt) return 0;

    const period = periodKey(campaign.frequency, now);
    const baseWhere = audienceWhere(tenantId, campaign, now);

    // Keyset pagination (id > lastId) — no OFFSET scan as the audience grows. Each page becomes
    // one bounded ISSUE_BATCH so a whale campaign turns into many small jobs that interleave.
    let pages = 0;
    let lastId = "";
    for (;;) {
      const members = await this.prisma.member.findMany({
        where: { ...baseWhere, id: { gt: lastId } },
        orderBy: { id: "asc" },
        take: ISSUE_PAGE_SIZE,
        select: { id: true },
      });
      if (members.length === 0) break;
      lastId = members[members.length - 1].id;

      await this.enqueueBatch(
        campaignId,
        tenantId,
        period,
        pages,
        members.map((m) => m.id),
      );
      pages++;

      if (members.length < ISSUE_PAGE_SIZE) break;
    }

    this.logger.log(`Campaign ${campaignId}: planned ${pages} batch(es) for period ${period}`);
    return pages;
  }

  private async enqueueBatch(
    campaignId: string,
    tenantId: string,
    period: string,
    pageIndex: number,
    memberIds: string[],
  ): Promise<void> {
    const job: IssueBatchJob = { campaignId, tenantId, period, memberIds };
    // Deterministic jobId dedupes a planner retry re-enqueuing the same page.
    await this.queue.add(ISSUE_BATCH, job, {
      jobId: batchJobId(campaignId, period, pageIndex),
      attempts: 3,
      backoff: { type: "exponential", delay: 2_000 },
      removeOnComplete: true,
      removeOnFail: 100,
    });
  }

  // Worker: issue one page of members. Re-loads rewards so the batch sees current reward state
  // (the planner doesn't carry them). Returns the number of new rewards written.
  private async runBatch({
    campaignId,
    tenantId,
    period,
    memberIds,
  }: IssueBatchJob): Promise<number> {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id: campaignId, tenantId },
      include: { rewards: { include: { reward: true } } },
    });
    if (!campaign) return 0;
    const rewards = campaign.rewards.map((cr) => cr.reward).filter((r) => !r.deletedAt);
    if (rewards.length === 0 || memberIds.length === 0) return 0;

    const issued = await this.issuePage(campaignId, tenantId, rewards, period, memberIds);

    // One REWARD_ISSUED event per batch, so events/metric scale with batch count, not member
    // count. Idempotent-safe: a re-run issues 0 and emits nothing.
    if (issued > 0) {
      this.rewardsIssued.inc(issued);
      await this.prisma.outboxEvent.create({
        data: { tenantId, eventType: "REWARD_ISSUED", payload: { campaignId, issued } },
      });
    }
    this.logger.log(
      `Campaign ${campaignId}: batch issued ${issued} reward(s) for period ${period}`,
    );
    return issued;
  }

  // Batch-issues one page of members. Returns the number of new rewards written.
  private async issuePage(
    campaignId: string,
    tenantId: string,
    rewards: RewardRow[],
    period: string,
    memberIds: string[],
  ): Promise<number> {
    // Candidate (member, reward) pairs for this page.
    const candidates = memberIds.flatMap((memberId) =>
      rewards.map((reward) => ({
        memberId,
        reward,
        key: idempotencyKey(campaignId, memberId, reward.id, period),
      })),
    );

    // Skip what's already been issued this period (one query instead of N inserts-that-fail).
    const existing = new Set(
      (
        await this.prisma.rewardTransaction.findMany({
          where: { idempotencyKey: { in: candidates.map((c) => c.key) } },
          select: { idempotencyKey: true },
        })
      ).map((e) => e.idempotencyKey),
    );
    const fresh = candidates.filter((c) => !existing.has(c.key));
    if (fresh.length === 0) return 0;

    const rows: Prisma.RewardTransactionCreateManyInput[] = fresh.map((c) => ({
      tenantId,
      refCode: refCode(REF_PREFIX.transaction),
      memberId: c.memberId,
      campaignId,
      rewardId: c.reward.id,
      type: c.reward.type,
      pointsAwarded: c.reward.type === RewardType.POINTS ? c.reward.pointsValue : null,
      voucherCode: c.reward.type === RewardType.VOUCHER ? genVoucher(c.reward.id) : null,
      idempotencyKey: c.key,
    }));

    let insertedCount = 0;
    await this.tenant.withTenantTx(this.prisma, async (tx) => {
      // createManyAndReturn returns only actually-inserted rows so point deltas are computed
      // from the real insert set, not the pre-check candidates. This closes the race where
      // a concurrent batch inserts the same rows between the findMany check and the createMany,
      // which would otherwise cause skipDuplicates to silently drop rows while deltas still apply.
      const inserted = await tx.rewardTransaction.createManyAndReturn({
        data: rows,
        skipDuplicates: true,
        select: { memberId: true, type: true, pointsAwarded: true },
      });
      insertedCount = inserted.length;

      // Group by identical delta so the common case (everyone gets the same points reward)
      // resolves to a single updateMany rather than N per-member statements.
      const deltaByMember = new Map<string, number>();
      for (const row of inserted) {
        if (row.type === RewardType.POINTS && row.pointsAwarded) {
          deltaByMember.set(
            row.memberId,
            (deltaByMember.get(row.memberId) ?? 0) + row.pointsAwarded,
          );
        }
      }
      const membersByDelta = new Map<number, string[]>();
      for (const [memberId, delta] of deltaByMember) {
        (membersByDelta.get(delta) ?? membersByDelta.set(delta, []).get(delta)!).push(memberId);
      }
      // LoyaltyService is the single writer for pointsBalance — hand it the grouped deltas.
      if (membersByDelta.size > 0) {
        await this.loyalty.applyPointsDeltas(tx, membersByDelta);
      }
    });

    return insertedCount;
  }
}

function genVoucher(rewardId: string): string {
  return `${rewardId.slice(0, 4).toUpperCase()}-${randomBytes(4).toString("hex").toUpperCase()}`;
}
