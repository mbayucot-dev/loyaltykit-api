import {
  PrismaClient, Role, RewardType, CampaignStatus, CampaignFrequency,
} from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import * as bcrypt from "bcrypt";
import { refCode, REF_PREFIX } from "../src/common/ref-code";

// Seed writes across tenants, so it connects as the owner (DIRECT_URL) which bypasses RLS.
// Prisma 7: the connection is supplied via the pg driver adapter, not `datasources`.
const prisma = new PrismaClient({
  adapter: new PrismaPg((process.env.DIRECT_URL || process.env.DATABASE_URL) as string),
});

const monthOf = (d: Date) => d.getUTCMonth() + 1;

async function main() {
  const acme = await prisma.tenant.upsert({
    where: { slug: "acme" },
    create: { refCode: refCode(REF_PREFIX.tenant), name: "Acme Rewards", slug: "acme", logoUrl: "https://placehold.co/80x80?text=Acme" },
    update: { logoUrl: "https://placehold.co/80x80?text=Acme" },
  });
  const globex = await prisma.tenant.upsert({
    where: { slug: "globex" },
    create: { refCode: refCode(REF_PREFIX.tenant), name: "Globex Loyalty", slug: "globex", logoUrl: "https://placehold.co/80x80?text=Globex" },
    update: {},
  });

  const hash = await bcrypt.hash("password123", 10);

  await prisma.user.upsert({
    where: { email: "admin@acme.com" },
    create: { email: "admin@acme.com", passwordHash: hash, name: "Acme Admin", tenantId: acme.id, role: Role.ADMIN, isPlatformAdmin: true },
    update: { isPlatformAdmin: true },
  });
  await prisma.user.upsert({
    where: { email: "manager@acme.com" },
    create: { email: "manager@acme.com", passwordHash: hash, name: "Acme Manager", tenantId: acme.id, role: Role.MANAGER },
    update: { role: Role.MANAGER },
  });
  await prisma.user.upsert({
    where: { email: "member@acme.com" },
    create: { email: "member@acme.com", passwordHash: hash, name: "Acme Staff", tenantId: acme.id, role: Role.MEMBER },
    update: {},
  });
  await prisma.user.upsert({
    where: { email: "user@globex.com" },
    create: { email: "user@globex.com", passwordHash: hash, name: "Globex Admin", tenantId: globex.id, role: Role.ADMIN },
    update: {},
  });

  // --- Loyalty members (the reward audience) — varied birth months & ages ---
  const acmeMembers = [
    { email: "alice@example.com", firstName: "Alice", lastName: "N", birthDate: new Date("1998-06-15") },
    { email: "bob@example.com", firstName: "Bob", lastName: "M", birthDate: new Date("2003-06-02") },
    { email: "carol@example.com", firstName: "Carol", lastName: "P", birthDate: new Date("1990-03-20") },
    { email: "dave@example.com", firstName: "Dave", lastName: "Q", birthDate: new Date("2005-11-11") },
    { email: "erin@example.com", firstName: "Erin", lastName: "R", birthDate: new Date("2000-06-30") },
    { email: "frank@example.com", firstName: "Frank", lastName: "S", birthDate: new Date("1985-12-01") },
    { email: "grace@example.com", firstName: "Grace", lastName: "T", birthDate: new Date("2004-01-09") },
    { email: "heidi@example.com", firstName: "Heidi", lastName: "U", birthDate: new Date("1995-06-25") },
  ];
  for (const m of acmeMembers) {
    await prisma.member.upsert({
      where: { tenantId_email: { tenantId: acme.id, email: m.email } },
      create: { ...m, tenantId: acme.id, refCode: refCode(REF_PREFIX.member), birthMonth: monthOf(m.birthDate) },
      update: {},
    });
  }
  await prisma.member.upsert({
    where: { tenantId_email: { tenantId: globex.id, email: "zoe@globex.com" } },
    create: { email: "zoe@globex.com", firstName: "Zoe", refCode: refCode(REF_PREFIX.member), birthDate: new Date("1999-06-10"), birthMonth: 6, tenantId: globex.id },
    update: {},
  });

  // --- Rewards ---
  const validFrom = new Date("2026-01-01");
  const validTo = new Date("2026-12-31");
  if ((await prisma.reward.count({ where: { tenantId: acme.id } })) === 0) {
    await prisma.reward.createMany({
      data: [
        { tenantId: acme.id, refCode: refCode(REF_PREFIX.reward), name: "Birthday $10 Voucher", type: RewardType.VOUCHER, voucherValue: "$10 off", merchant: "Acme Store", validFrom, validTo },
        { tenantId: acme.id, refCode: refCode(REF_PREFIX.reward), name: "100 Loyalty Points", type: RewardType.POINTS, pointsValue: 100, validFrom, validTo },
      ],
    });
  }
  const rewards = await prisma.reward.findMany({ where: { tenantId: acme.id }, orderBy: { name: "asc" } });

  // --- Campaigns ---
  if ((await prisma.campaign.count({ where: { tenantId: acme.id } })) === 0) {
    // Birthday-month campaign for June (current month in the seed scenario), ACTIVE.
    await prisma.campaign.create({
      data: {
        tenantId: acme.id,
        refCode: refCode(REF_PREFIX.campaign),
        name: "June Birthday Treat",
        status: CampaignStatus.ACTIVE,
        frequency: CampaignFrequency.YEARLY,
        birthMonth: 6,
        startsAt: validFrom,
        endsAt: validTo,
        rewards: { create: rewards.map((r) => ({ rewardId: r.id })) },
      },
    });
    // Young-members welcome (<= 25), still a DRAFT.
    const pointsReward = rewards.find((r) => r.type === RewardType.POINTS);
    await prisma.campaign.create({
      data: {
        tenantId: acme.id,
        refCode: refCode(REF_PREFIX.campaign),
        name: "Young Members Welcome",
        status: CampaignStatus.DRAFT,
        frequency: CampaignFrequency.ONCE,
        maxAge: 25,
        startsAt: validFrom,
        endsAt: validTo,
        rewards: pointsReward ? { create: [{ rewardId: pointsReward.id }] } : undefined,
      },
    });
  }

  console.log("Seeded loyalty data:");
  console.log("  Tenant A (acme):   admin@acme.com (PLATFORM ADMIN) / manager@acme.com (MANAGER) / member@acme.com (staff)");
  console.log("  Tenant B (globex): user@globex.com");
  console.log("  All passwords: password123");
  console.log(`  Acme members: ${acmeMembers.length} (4 with June birthdays) · 2 rewards · 2 campaigns`);
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
