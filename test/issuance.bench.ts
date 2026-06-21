/**
 * Issuance throughput + correctness benchmark.
 *
 *   npx ts-node test/issuance.bench.ts          # default 5000 members
 *   BENCH_N=20000 npx ts-node test/issuance.bench.ts
 *
 * Seeds a throwaway tenant with N members matching one campaign, runs the real
 * IssuanceProcessor against Docker Postgres, and reports rewards/sec. Asserts the
 * full set is issued once, points are correct, and a re-run issues nothing (idempotent).
 */
import {
  PrismaClient,
  RewardType,
  CampaignStatus,
  CampaignFrequency,
} from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { IssuanceProcessor } from "@/issuance/issuance.processor";
import { ISSUE_CAMPAIGN } from "@/issuance/issuance.constants";
import { refCode, REF_PREFIX } from "@/common/ref-code";

const N = Number(process.env.BENCH_N || 5000);
const POINTS = 100;
const SLUG = "bench-tenant";

// Bench connects as the owner (DIRECT_URL) so it can seed cross-tenant data; RLS is bypassed.
// Prisma 7: connection comes from the pg driver adapter, not `datasources`.
const prisma = new PrismaClient({
  adapter: new PrismaPg((process.env.DIRECT_URL || process.env.DATABASE_URL) as string),
});

// Stub TenantService for the directly-constructed processor (owner connection bypasses RLS).
const tenantStub: any = {
  runAsTenant: (_id: string, fn: () => any) => fn(),
  withTenantTx: (p: any, fn: (tx: any) => any) => p.$transaction(fn),
};

// Stub LoyaltyService (single writer) — real grouped-updateMany increment, so the
// bench's points-correctness assertions still exercise the actual balance write.
const loyaltyStub: any = {
  applyPointsDeltas: async (tx: any, membersByDelta: Map<number, string[]>) => {
    for (const [delta, ids] of membersByDelta) {
      await tx.member.updateMany({
        where: { id: { in: ids } },
        data: { pointsBalance: { increment: delta } },
      });
    }
  },
};

async function cleanup(tenantId?: string) {
  const t = tenantId ?? (await prisma.tenant.findUnique({ where: { slug: SLUG } }))?.id;
  if (!t) return;
  await prisma.rewardTransaction.deleteMany({ where: { tenantId: t } });
  await prisma.outboxEvent.deleteMany({ where: { tenantId: t } });
  await prisma.campaign.deleteMany({ where: { tenantId: t } }); // cascades CampaignReward
  await prisma.reward.deleteMany({ where: { tenantId: t } });
  await prisma.member.deleteMany({ where: { tenantId: t } });
  await prisma.tenant.delete({ where: { id: t } });
}

async function main() {
  await cleanup();

  const tenant = await prisma.tenant.create({
    data: { name: "Bench", slug: SLUG, refCode: refCode(REF_PREFIX.tenant) },
  });
  console.log(`Seeding ${N} members…`);

  // Bulk-insert members (all June birthdays so one campaign matches every one).
  const batch = 5000;
  for (let i = 0; i < N; i += batch) {
    await prisma.member.createMany({
      data: Array.from({ length: Math.min(batch, N - i) }, (_, j) => ({
        tenantId: tenant.id,
        refCode: refCode(REF_PREFIX.member),
        email: `bench-${i + j}@example.com`,
        birthDate: new Date("1990-06-15"),
        birthMonth: 6,
      })),
    });
  }

  const reward = await prisma.reward.create({
    data: {
      tenantId: tenant.id,
      refCode: refCode(REF_PREFIX.reward),
      name: "Bench Points",
      type: RewardType.POINTS,
      pointsValue: POINTS,
      validFrom: new Date("2000-01-01"),
      validTo: new Date("2999-12-31"),
    },
  });
  const campaign = await prisma.campaign.create({
    data: {
      tenantId: tenant.id,
      refCode: refCode(REF_PREFIX.campaign),
      name: "Bench",
      status: CampaignStatus.ACTIVE,
      frequency: CampaignFrequency.ONCE,
      birthMonth: 6,
      startsAt: new Date("2000-01-01"),
      endsAt: new Date("2999-12-31"),
      rewards: { create: [{ rewardId: reward.id }] },
    },
  });

  const counter: any = { inc: () => {} };
  const histogram: any = { startTimer: () => () => {} };
  // Stub queue: the planner calls queue.add(ISSUE_BATCH, …); we collect those jobs and run them
  // through the same processor in-process — the two-phase (planner → batch) flow, end to end.
  const batches: any[] = [];
  const queueStub: any = {
    add: (name: string, data: any) => {
      batches.push({ name, data });
      return Promise.resolve();
    },
  };
  const processor = new IssuanceProcessor(
    prisma as any,
    tenantStub,
    loyaltyStub,
    queueStub,
    queueStub,
    counter,
    counter,
    histogram,
  );

  const runCampaign = async (): Promise<number> => {
    batches.length = 0;
    await processor.process({
      name: ISSUE_CAMPAIGN,
      data: { campaignId: campaign.id, tenantId: tenant.id },
    } as any);
    let issued = 0;
    for (const b of batches)
      issued += await processor.process({ name: b.name, data: b.data } as any);
    return issued;
  };

  // --- Run 1: cold issuance ---
  const t0 = Date.now();
  const issued = await runCampaign();
  const ms = Date.now() - t0;
  const rate = Math.round((issued / ms) * 1000);
  console.log(
    `\nRun 1: issued ${issued} rewards in ${ms}ms  →  ${rate.toLocaleString()} rewards/sec`,
  );

  // --- Correctness ---
  const txCount = await prisma.rewardTransaction.count({ where: { campaignId: campaign.id } });
  const pointsAgg = await prisma.member.aggregate({
    where: { tenantId: tenant.id },
    _sum: { pointsBalance: true },
    _min: { pointsBalance: true },
    _max: { pointsBalance: true },
  });
  assert(issued === N, `issued ${issued} !== ${N}`);
  assert(txCount === N, `transactions ${txCount} !== ${N}`);
  assert(
    pointsAgg._min.pointsBalance === POINTS && pointsAgg._max.pointsBalance === POINTS,
    `every member should have exactly ${POINTS} points`,
  );

  // --- Run 2: idempotent re-run ---
  const t1 = Date.now();
  const issued2 = await runCampaign();
  console.log(`Run 2 (idempotent): issued ${issued2} in ${Date.now() - t1}ms`);
  const txCount2 = await prisma.rewardTransaction.count({ where: { campaignId: campaign.id } });
  assert(issued2 === 0, `re-run should issue 0, got ${issued2}`);
  assert(txCount2 === N, `re-run must not create duplicates (${txCount2} !== ${N})`);
  const pointsAfter = await prisma.member.aggregate({
    where: { tenantId: tenant.id },
    _max: { pointsBalance: true },
  });
  assert(pointsAfter._max.pointsBalance === POINTS, `points must not double on re-run`);

  console.log(`\n✅ Correct: ${N} issued once, ${POINTS} pts each, re-run was a no-op.`);

  await cleanup(tenant.id);
  await prisma.$disconnect();
}

function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error(`❌ ${msg}`);
    process.exit(1);
  }
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
