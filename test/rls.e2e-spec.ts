import { INestApplication, VersioningType } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "@/app.module";
import { TenantService } from "@/common/cls/tenant.service";
import { PrismaService } from "@/prisma/prisma.service";

/**
 * RLS / tenant isolation tests and CHECK constraint enforcement.
 *
 * These tests verify two independent DB-level guarantees:
 *
 * 1. Postgres RLS: the `loyaltykit_app` role (subject to RLS) cannot see rows
 *    belonging to a different tenant, regardless of how queries are issued.
 *    Run against the real app + Docker Postgres.
 *
 * 2. CHECK constraints (added by 20260620000000_add_check_constraints): the DB
 *    rejects invalid data even when the app layer is bypassed (future code paths,
 *    direct SQL, migration bugs, etc.).
 */
describe("RLS / tenant isolation + DB check constraints (e2e integration)", () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let prisma: PrismaService;
  let tenantService: TenantService;

  let tenantAId: string;
  let tenantBId: string;
  let memberAId: string;
  let memberBId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();
    http = request(app.getHttpServer());
    prisma = app.get(PrismaService);
    tenantService = app.get(TenantService);

    // Register two isolated tenants.
    const ts = Date.now();
    const regA = await http
      .post("/api/v1/auth/register")
      .send({
        email: `rls-a-${ts}@example.com`,
        password: "password123",
        name: "RLS-A",
        tenantSlug: `rls-a-${ts}`,
      })
      .expect(201);
    tenantAId = regA.body.user.tenantId;

    const regB = await http
      .post("/api/v1/auth/register")
      .send({
        email: `rls-b-${ts}@example.com`,
        password: "password123",
        name: "RLS-B",
        tenantSlug: `rls-b-${ts}`,
      })
      .expect(201);
    tenantBId = regB.body.user.tenantId;

    // Create one member in each tenant.
    const mA = (
      await http
        .post("/api/v1/members")
        .set({ Authorization: `Bearer ${regA.body.accessToken}` })
        .send({ email: `member-a-${ts}@test.com`, birthDate: "1990-01-01" })
        .expect(201)
    ).body;
    memberAId = mA.id;

    const mB = (
      await http
        .post("/api/v1/members")
        .set({ Authorization: `Bearer ${regB.body.accessToken}` })
        .send({ email: `member-b-${ts}@test.com`, birthDate: "1990-06-15" })
        .expect(201)
    ).body;
    memberBId = mB.id;
  });

  afterAll(() => app.close());

  // ---------------------------------------------------------------------------
  // 1. RLS: cross-tenant isolation
  // ---------------------------------------------------------------------------
  describe("cross-tenant isolation via Postgres RLS", () => {
    it("tenant A sees only its own members", async () => {
      const rows = await tenantService.runAsTenant(tenantAId, () =>
        prisma.member.findMany({ select: { id: true, tenantId: true } }),
      );
      expect(rows.length).toBeGreaterThanOrEqual(1);
      expect(rows.every((r) => r.tenantId === tenantAId)).toBe(true);
      expect(rows.find((r) => r.id === memberBId)).toBeUndefined();
    });

    it("tenant B sees only its own members", async () => {
      const rows = await tenantService.runAsTenant(tenantBId, () =>
        prisma.member.findMany({ select: { id: true, tenantId: true } }),
      );
      expect(rows.length).toBeGreaterThanOrEqual(1);
      expect(rows.every((r) => r.tenantId === tenantBId)).toBe(true);
      expect(rows.find((r) => r.id === memberAId)).toBeUndefined();
    });

    it("findUnique with tenant B member ID returns null when tenant A context is set", async () => {
      const result = await tenantService.runAsTenant(tenantAId, () =>
        prisma.member.findUnique({ where: { id: memberBId } }),
      );
      // RLS hides the row — Prisma returns null rather than throwing
      expect(result).toBeNull();
    });

    it("a non-existent tenant ID matches zero rows (fail-closed)", async () => {
      const fakeId = "00000000-0000-0000-0000-ffffffffffff";
      const rows = await tenantService.runAsTenant(fakeId, () => prisma.member.findMany());
      expect(rows).toHaveLength(0);
    });

    it("tenant A sees only its own rewards", async () => {
      // Tenant A registered with no rewards — but we can verify cross-tenant opacity.
      const tsReward = Date.now();
      const regA2 = await http
        .post("/api/v1/auth/register")
        .send({
          email: `rls-ar-${tsReward}@example.com`,
          password: "password123",
          name: "RLS-AR",
          tenantSlug: `rls-ar-${tsReward}`,
        })
        .expect(201);
      const rls2TenantId = regA2.body.user.tenantId;

      // Create a reward in the new tenant.
      await http
        .post("/api/v1/rewards")
        .set({ Authorization: `Bearer ${regA2.body.accessToken}` })
        .send({
          name: "Secret Reward",
          type: "POINTS",
          pointsValue: 999,
          validFrom: "2026-01-01",
          validTo: "2029-12-31",
        })
        .expect(201);

      // Querying rewards as tenant A should not see tenant rls2's reward.
      const rowsA = await tenantService.runAsTenant(tenantAId, () =>
        prisma.reward.findMany({ select: { tenantId: true } }),
      );
      expect(rowsA.every((r) => r.tenantId === tenantAId)).toBe(true);

      const rowsRls2 = await tenantService.runAsTenant(rls2TenantId, () =>
        prisma.reward.findMany({ select: { tenantId: true } }),
      );
      expect(rowsRls2.every((r) => r.tenantId === rls2TenantId)).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // 2. CHECK constraints — DB rejects invalid data bypassed at the app layer
  // ---------------------------------------------------------------------------
  describe("DB check constraints enforce data invariants", () => {
    it("Reward: validTo <= validFrom is rejected", async () => {
      await expect(
        tenantService.runAsTenant(tenantAId, () =>
          prisma.reward.create({
            data: {
              refCode: `RWD-CHK-A-${Date.now()}`,
              tenantId: tenantAId,
              name: "Bad Date Reward",
              type: "POINTS",
              pointsValue: 10,
              validFrom: new Date("2029-01-01"),
              validTo: new Date("2026-01-01"),
            },
          }),
        ),
      ).rejects.toThrow();
    });

    it("Reward: POINTS type with no pointsValue is rejected", async () => {
      await expect(
        tenantService.runAsTenant(tenantAId, () =>
          prisma.reward.create({
            data: {
              refCode: `RWD-CHK-B-${Date.now()}`,
              tenantId: tenantAId,
              name: "Points No Value",
              type: "POINTS",
              validFrom: new Date("2026-01-01"),
              validTo: new Date("2029-12-31"),
              // pointsValue intentionally omitted — violates reward_points_requires_value_chk
            },
          }),
        ),
      ).rejects.toThrow();
    });

    it("Reward: VOUCHER type with no voucherValue is rejected", async () => {
      await expect(
        tenantService.runAsTenant(tenantAId, () =>
          prisma.reward.create({
            data: {
              refCode: `RWD-CHK-C-${Date.now()}`,
              tenantId: tenantAId,
              name: "Voucher No Value",
              type: "VOUCHER",
              validFrom: new Date("2026-01-01"),
              validTo: new Date("2029-12-31"),
              // voucherValue intentionally omitted — violates reward_voucher_requires_value_chk
            },
          }),
        ),
      ).rejects.toThrow();
    });

    it("Reward: zero pointsValue is rejected", async () => {
      await expect(
        tenantService.runAsTenant(tenantAId, () =>
          prisma.reward.create({
            data: {
              refCode: `RWD-CHK-D-${Date.now()}`,
              tenantId: tenantAId,
              name: "Zero Points",
              type: "POINTS",
              pointsValue: 0, // violates reward_points_value_positive_chk
              validFrom: new Date("2026-01-01"),
              validTo: new Date("2029-12-31"),
            },
          }),
        ),
      ).rejects.toThrow();
    });

    it("Campaign: endsAt <= startsAt is rejected", async () => {
      await expect(
        tenantService.runAsTenant(tenantAId, () =>
          prisma.campaign.create({
            data: {
              refCode: `CMP-CHK-A-${Date.now()}`,
              tenantId: tenantAId,
              name: "Bad Date Campaign",
              startsAt: new Date("2029-01-01"),
              endsAt: new Date("2026-01-01"),
            },
          }),
        ),
      ).rejects.toThrow();
    });

    it("Campaign: maxAge <= minAge is rejected", async () => {
      await expect(
        tenantService.runAsTenant(tenantAId, () =>
          prisma.campaign.create({
            data: {
              refCode: `CMP-CHK-B-${Date.now()}`,
              tenantId: tenantAId,
              name: "Bad Age Range",
              startsAt: new Date("2026-01-01"),
              endsAt: new Date("2029-12-31"),
              minAge: 40,
              maxAge: 30, // violates campaign_age_range_valid_chk
            },
          }),
        ),
      ).rejects.toThrow();
    });

    it("Campaign: birthMonth out of range is rejected", async () => {
      await expect(
        tenantService.runAsTenant(tenantAId, () =>
          prisma.campaign.create({
            data: {
              refCode: `CMP-CHK-C-${Date.now()}`,
              tenantId: tenantAId,
              name: "Bad Month",
              startsAt: new Date("2026-01-01"),
              endsAt: new Date("2029-12-31"),
              birthMonth: 13, // violates campaign_birth_month_range_chk
            },
          }),
        ),
      ).rejects.toThrow();
    });

    it("Member: negative pointsBalance is rejected", async () => {
      // pointsBalance_nonneg constraint was in the init migration; guard against regression.
      await expect(
        tenantService.runAsTenant(tenantAId, () =>
          prisma.member.update({
            where: { id: memberAId },
            data: { pointsBalance: -1 },
          }),
        ),
      ).rejects.toThrow();
    });
  });
});
