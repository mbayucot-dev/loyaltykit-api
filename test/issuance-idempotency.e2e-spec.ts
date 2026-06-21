import { INestApplication, VersioningType } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "@/app.module";
import { TenantService } from "@/common/cls/tenant.service";
import { PrismaService } from "@/prisma/prisma.service";

/**
 * Issuance idempotency and concurrency-safety suite.
 *
 * These tests guard the fix for the issuance race condition: when a concurrent worker
 * inserts some rows between the idempotency pre-check and the createManyAndReturn call,
 * `skipDuplicates: true` silently drops those rows. The old code computed point deltas
 * from the pre-check set (`fresh`), so skipped rows still had their deltas applied — a
 * double-count. The fix: derive deltas from `createManyAndReturn`'s actual return value.
 *
 * Run against the real app + Docker Postgres/Redis.
 */
describe("Issuance idempotency / concurrency-safety (e2e integration)", () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let tenantService: TenantService;
  let prisma: PrismaService;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();
    http = request(app.getHttpServer());
    tenantService = app.get(TenantService);
    prisma = app.get(PrismaService);
  });

  afterAll(() => app.close());

  /**
   * Full issuance cycle, run twice — the second run must be a pure no-op at the DB level
   * (no inserts, no balance changes). This is the steady-state idempotency guarantee.
   */
  describe("repeated campaign run is idempotent", () => {
    it("running the same campaign twice produces no extra transactions or balance changes", async () => {
      const slug = `idem-${Date.now()}`;
      const reg = await http
        .post("/api/v1/auth/register")
        .send({
          email: `${slug}@example.com`,
          password: "password123",
          name: "Idem",
          tenantSlug: slug,
        })
        .expect(201);
      const { accessToken } = reg.body;
      const authHdr = { Authorization: `Bearer ${accessToken}` };

      const m1 = (
        await http
          .post("/api/v1/members")
          .set(authHdr)
          .send({ email: "idem-m1@test.com", birthDate: "1990-01-01" })
          .expect(201)
      ).body;
      const m2 = (
        await http
          .post("/api/v1/members")
          .set(authHdr)
          .send({ email: "idem-m2@test.com", birthDate: "1990-01-01" })
          .expect(201)
      ).body;
      const reward = (
        await http
          .post("/api/v1/rewards")
          .set(authHdr)
          .send({
            name: "Idem Reward",
            type: "POINTS",
            pointsValue: 50,
            validFrom: "2026-01-01",
            validTo: "2029-12-31",
          })
          .expect(201)
      ).body;
      const camp = (
        await http
          .post("/api/v1/campaigns")
          .set(authHdr)
          .send({
            name: "Idem Campaign",
            frequency: "ONCE",
            startsAt: "2026-01-01",
            endsAt: "2029-12-31",
            rewardIds: [reward.id],
          })
          .expect(201)
      ).body;
      await http
        .patch(`/api/v1/campaigns/${camp.id}/status`)
        .set(authHdr)
        .send({ status: "ACTIVE", version: camp.version })
        .expect(200);

      // First run — both members should receive the reward.
      await http.post(`/api/v1/campaigns/${camp.id}/run`).set(authHdr).expect(202);
      await pollUntil(async () => {
        const res = await http.get(`/api/v1/transactions?campaignId=${camp.id}`).set(authHdr);
        return res.body.total >= 2 ? true : null;
      });

      const afterFirst = (await http.get("/api/v1/members?limit=100").set(authHdr)).body.data;
      const m1BalAfterFirst = afterFirst.find((m: any) => m.id === m1.id)?.pointsBalance ?? 0;
      const m2BalAfterFirst = afterFirst.find((m: any) => m.id === m2.id)?.pointsBalance ?? 0;
      expect(m1BalAfterFirst).toBe(50);
      expect(m2BalAfterFirst).toBe(50);

      // Second run — all idempotency keys exist, batch should insert nothing.
      await http.post(`/api/v1/campaigns/${camp.id}/run`).set(authHdr).expect(202);
      // Poll until total is still 2 (not 4), indicating no duplicate inserts.
      await pollUntil(async () => {
        const res = await http.get(`/api/v1/transactions?campaignId=${camp.id}`).set(authHdr);
        return res.body.total === 2 ? true : null;
      });

      const afterSecond = (await http.get("/api/v1/members?limit=100").set(authHdr)).body.data;
      const m1BalAfterSecond = afterSecond.find((m: any) => m.id === m1.id)?.pointsBalance ?? 0;
      const m2BalAfterSecond = afterSecond.find((m: any) => m.id === m2.id)?.pointsBalance ?? 0;
      expect(m1BalAfterSecond).toBe(50); // unchanged
      expect(m2BalAfterSecond).toBe(50); // unchanged
    });
  });

  /**
   * Concurrent-race scenario: m1's transaction is pre-inserted (simulating a worker that won
   * the DB race), then the batch runs. The batch's createManyAndReturn must return only the
   * newly-inserted row (m2), so m1's balance is NOT incremented a second time.
   *
   * Old bug: `rows.length` was used instead of `inserted.length`, and deltas were computed
   * from the pre-check `fresh` set rather than the actual insertions. If m1's key was added
   * between the pre-check and createManyAndReturn, m1 would get +50 even though their row was
   * skipped — corrupting the balance.
   */
  describe("concurrent-write safety: skipDuplicates does not double-count points", () => {
    it("balance is correct when a pre-existing row causes skipDuplicates to fire mid-batch", async () => {
      const slug = `race-${Date.now()}`;
      const reg = await http
        .post("/api/v1/auth/register")
        .send({
          email: `${slug}@example.com`,
          password: "password123",
          name: "Race",
          tenantSlug: slug,
        })
        .expect(201);
      const { accessToken, user } = reg.body;
      const tenantId = user.tenantId as string;
      const authHdr = { Authorization: `Bearer ${accessToken}` };

      const m1 = (
        await http
          .post("/api/v1/members")
          .set(authHdr)
          .send({ email: "race-m1@test.com", birthDate: "1990-01-01" })
          .expect(201)
      ).body;
      const m2 = (
        await http
          .post("/api/v1/members")
          .set(authHdr)
          .send({ email: "race-m2@test.com", birthDate: "1990-01-01" })
          .expect(201)
      ).body;
      const reward = (
        await http
          .post("/api/v1/rewards")
          .set(authHdr)
          .send({
            name: "Race Reward",
            type: "POINTS",
            pointsValue: 100,
            validFrom: "2026-01-01",
            validTo: "2029-12-31",
          })
          .expect(201)
      ).body;
      const camp = (
        await http
          .post("/api/v1/campaigns")
          .set(authHdr)
          .send({
            name: "Race Campaign",
            frequency: "ONCE",
            startsAt: "2026-01-01",
            endsAt: "2029-12-31",
            rewardIds: [reward.id],
          })
          .expect(201)
      ).body;
      await http
        .patch(`/api/v1/campaigns/${camp.id}/status`)
        .set(authHdr)
        .send({ status: "ACTIVE", version: camp.version })
        .expect(200);

      // Simulate "worker 1 won the race": directly insert m1's transaction row AND update their
      // balance — exactly what a winning concurrent worker would have committed.
      const idemKey = `${camp.id}:${m1.id}:${reward.id}:once`;
      await tenantService.runAsTenant(tenantId, () =>
        tenantService.withTenantTx(prisma, async (tx) => {
          await tx.rewardTransaction.create({
            data: {
              tenantId,
              refCode: `TXN-RACE-${Date.now()}`,
              memberId: m1.id,
              campaignId: camp.id,
              rewardId: reward.id,
              type: "POINTS",
              pointsAwarded: 100,
              idempotencyKey: idemKey,
            },
          });
          await tx.member.update({
            where: { id: m1.id },
            data: { pointsBalance: { increment: 100 } },
          });
        }),
      );

      // "Worker 2" now runs the batch. m1's key already exists in the DB, so
      // createManyAndReturn skips it and returns only m2's row. Deltas must be
      // computed from the returned rows, not from the pre-check `fresh` set.
      await http.post(`/api/v1/campaigns/${camp.id}/run`).set(authHdr).expect(202);
      // Wait for m2's transaction to appear (total must reach 2 = pre-inserted m1 + batch m2).
      await pollUntil(async () => {
        const res = await http.get(`/api/v1/transactions?campaignId=${camp.id}`).set(authHdr);
        return res.body.total >= 2 ? true : null;
      });

      const members = (await http.get("/api/v1/members?limit=100").set(authHdr)).body.data;
      const m1Bal = members.find((m: any) => m.id === m1.id)?.pointsBalance ?? -1;
      const m2Bal = members.find((m: any) => m.id === m2.id)?.pointsBalance ?? -1;

      // m1: pre-inserted with balance=100 by "worker 1". The batch skips m1's row and
      // must NOT apply the delta a second time (old bug: would produce 200).
      expect(m1Bal).toBe(100);
      // m2: freshly issued by the batch.
      expect(m2Bal).toBe(100);
    });
  });

  /**
   * Narrow DB behaviour test: createManyAndReturn with skipDuplicates returns only the
   * rows that were actually inserted, not the full input set.
   * This is the Postgres/Prisma contract the race-fix relies on.
   */
  describe("createManyAndReturn returns only newly inserted rows", () => {
    it("skips pre-existing rows and reflects accurate count in the return value", async () => {
      const slug = `cmar-${Date.now()}`;
      const reg = await http
        .post("/api/v1/auth/register")
        .send({
          email: `${slug}@example.com`,
          password: "password123",
          name: "CMAR",
          tenantSlug: slug,
        })
        .expect(201);
      const { accessToken, user } = reg.body;
      const tenantId = user.tenantId as string;
      const authHdr = { Authorization: `Bearer ${accessToken}` };

      const member = (
        await http
          .post("/api/v1/members")
          .set(authHdr)
          .send({ email: "cmar-m1@test.com", birthDate: "1990-01-01" })
          .expect(201)
      ).body;
      const reward = (
        await http
          .post("/api/v1/rewards")
          .set(authHdr)
          .send({
            name: "CMAR Reward",
            type: "POINTS",
            pointsValue: 10,
            validFrom: "2026-01-01",
            validTo: "2029-12-31",
          })
          .expect(201)
      ).body;
      const camp = (
        await http
          .post("/api/v1/campaigns")
          .set(authHdr)
          .send({
            name: "CMAR Campaign",
            frequency: "ONCE",
            startsAt: "2026-01-01",
            endsAt: "2029-12-31",
            rewardIds: [reward.id],
          })
          .expect(201)
      ).body;

      const existingKey = `${camp.id}:${member.id}:${reward.id}:once`;
      const newKey = `${camp.id}:${member.id}:${reward.id}:extra`;
      const ts = Date.now();

      // Insert the first row manually (pre-existing).
      await tenantService.runAsTenant(tenantId, () =>
        tenantService.withTenantTx(prisma, (tx) =>
          tx.rewardTransaction.create({
            data: {
              tenantId,
              refCode: `TXN-CMAR-A-${ts}`,
              memberId: member.id,
              campaignId: camp.id,
              rewardId: reward.id,
              type: "POINTS",
              pointsAwarded: 10,
              idempotencyKey: existingKey,
            },
          }),
        ),
      );

      // Now call createManyAndReturn with [existing, new].
      // Only [new] should be in the return value.
      const inserted = (await tenantService.runAsTenant(tenantId, () =>
        tenantService.withTenantTx(prisma, (tx) =>
          tx.rewardTransaction.createManyAndReturn({
            data: [
              {
                tenantId,
                refCode: `TXN-CMAR-B-${ts + 1}`,
                memberId: member.id,
                campaignId: camp.id,
                rewardId: reward.id,
                type: "POINTS",
                pointsAwarded: 10,
                idempotencyKey: existingKey, // already exists → skipped
              },
              {
                tenantId,
                refCode: `TXN-CMAR-C-${ts + 2}`,
                memberId: member.id,
                campaignId: camp.id,
                rewardId: reward.id,
                type: "POINTS",
                pointsAwarded: 10,
                idempotencyKey: newKey, // new → inserted
              },
            ],
            skipDuplicates: true,
            select: { idempotencyKey: true },
          }),
        ),
      )) as { idempotencyKey: string }[];

      // If this were `createMany` the return would be `{ count: 1 }` — no way to know
      // WHICH rows were inserted. createManyAndReturn gives us the actual rows.
      expect(inserted).toHaveLength(1);
      expect(inserted[0].idempotencyKey).toBe(newKey);
    });
  });
});

async function pollUntil<T>(fn: () => Promise<T | null>, tries = 15, delayMs = 500): Promise<T> {
  for (let i = 0; i < tries; i++) {
    const v = await fn();
    if (v !== null) return v;
    await new Promise((r) => setTimeout(r, delayMs));
  }
  throw new Error("pollUntil timed out");
}
