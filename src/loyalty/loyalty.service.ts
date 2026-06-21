import { Injectable, Logger } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { InjectMetric } from "@willsoto/nestjs-prometheus";
import type { Counter } from "prom-client";
import { Prisma, RewardType } from "@/generated/prisma/client";
import { PrismaService } from "@/prisma/prisma.service";
import { TenantService } from "@/common/cls/tenant.service";

/**
 * Single writer for Member.pointsBalance: the issuance worker hands its deltas here, and a
 * daily cron reconciles the cached balance against the immutable RewardTransaction ledger
 * (the source of truth). Nothing else mutates the balance.
 */
@Injectable()
export class LoyaltyService {
  private readonly logger = new Logger(LoyaltyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantService,
    @InjectMetric("points_balance_drift_total") private readonly drift: Counter<string>,
  ) {}

  // Applies points deltas inside the caller's tenant tx. `membersByDelta` groups members by
  // identical delta so the common case is a single updateMany — do NOT make this per-member.
  async applyPointsDeltas(
    tx: Prisma.TransactionClient,
    membersByDelta: Map<number, string[]>,
  ): Promise<void> {
    for (const [delta, ids] of membersByDelta) {
      await tx.member.updateMany({
        where: { id: { in: ids } },
        data: { pointsBalance: { increment: delta } },
      });
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async reconcileDaily(): Promise<number> {
    return this.reconcile();
  }

  // Compares each member's cached pointsBalance against the SUM of their POINTS transactions.
  // Logs + counts every mismatch (should be zero). Returns the drift count.
  async reconcile(): Promise<number> {
    // Tenant has no RLS, so list tenants then scan each one's members in its own RLS context.
    const tenants = await this.prisma.tenant.findMany({
      where: { deletedAt: null },
      select: { id: true },
    });

    let drifted = 0;
    for (const t of tenants) {
      drifted += await this.tenant.runAsTenant(t.id, () => this.reconcileTenant());
    }

    if (drifted)
      this.logger.error(`Points reconciliation found ${drifted} member(s) with balance drift`);
    return drifted;
  }

  private async reconcileTenant(): Promise<number> {
    const members = await this.prisma.member.findMany({
      select: { id: true, pointsBalance: true },
    });
    if (members.length === 0) return 0;

    // Expected balance = SUM(pointsAwarded) over POINTS transactions, grouped per member.
    const sums = await this.prisma.rewardTransaction.groupBy({
      by: ["memberId"],
      where: { type: RewardType.POINTS },
      _sum: { pointsAwarded: true },
    });
    const expectedByMember = new Map(sums.map((s) => [s.memberId, s._sum.pointsAwarded ?? 0]));

    let drifted = 0;
    for (const m of members) {
      const expected = expectedByMember.get(m.id) ?? 0;
      if (m.pointsBalance !== expected) {
        drifted++;
        this.drift.inc();
        this.logger.error(
          `Points drift on member ${m.id}: expected ${expected}, actual ${m.pointsBalance}`,
        );
      }
    }
    return drifted;
  }
}
