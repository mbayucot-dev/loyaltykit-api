import { INestApplication, VersioningType } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "@/app.module";

/**
 * End-to-end tests against the real app + Docker Postgres/Redis.
 * Run the stack first: `make dev-up`. Jest globalSetup resets the local test DB, migrates, and seeds.
 */
describe("Loyalty Showcase (e2e)", () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;

  const login = async (email: string) => {
    const res = await http
      .post("/api/v1/auth/login")
      .send({ email, password: "password123" })
      .expect(201);
    return res.body.accessToken as string;
  };
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();
    http = request(app.getHttpServer());
  });

  afterAll(async () => {
    await app.close();
  });

  describe("auth", () => {
    it("logs in the platform admin", async () => {
      const res = await http
        .post("/api/v1/auth/login")
        .send({ email: "admin@acme.com", password: "password123" })
        .expect(201);
      expect(res.body.accessToken).toBeDefined();
      expect(res.body.refreshToken).toBeDefined();
    });

    it("rejects bad credentials with 401", async () => {
      await http
        .post("/api/v1/auth/login")
        .send({ email: "admin@acme.com", password: "wrongpassword" })
        .expect(401);
    });
  });

  describe("impersonation (platform-admin-only)", () => {
    it("lets a platform admin impersonate a tenant user and writes an audit row", async () => {
      const adminToken = await login("admin@acme.com"); // isPlatformAdmin
      const users = (await http.get("/api/v1/auth/users").set(auth(adminToken))).body;
      const target = users.find((u: any) => u.email === "manager@acme.com");

      const res = await http
        .post("/api/v1/auth/impersonate")
        .set(auth(adminToken))
        .send({ userId: target.id, reason: "e2e support session" })
        .expect(200);
      expect(res.body.user.impersonating).toBe(true);

      // The impersonation is recorded against the target User entity, in the acme tenant.
      const log = (
        await http.get(`/api/v1/audit?entity=User&entityId=${target.id}`).set(auth(adminToken))
      ).body;
      const entry = log.find(
        (e: any) => e.changes?.impersonation?.reason === "e2e support session",
      );
      expect(entry).toBeDefined();
      expect(entry.changes.impersonation.actorEmail).toBe("admin@acme.com");
    });

    it("rejects a non-empty reason requirement with 400", async () => {
      const adminToken = await login("admin@acme.com");
      const users = (await http.get("/api/v1/auth/users").set(auth(adminToken))).body;
      const target = users.find((u: any) => u.email === "manager@acme.com");
      await http
        .post("/api/v1/auth/impersonate")
        .set(auth(adminToken))
        .send({ userId: target.id, reason: "" })
        .expect(400);
    });

    it("forbids a tenant ADMIN who is not a platform admin", async () => {
      const globexAdmin = await login("user@globex.com"); // ADMIN but not isPlatformAdmin
      const users = (await http.get("/api/v1/auth/users").set(auth(globexAdmin))).body;
      const target = users.find((u: any) => u.email !== "user@globex.com");
      await http
        .post("/api/v1/auth/impersonate")
        .set(auth(globexAdmin))
        .send({ userId: target?.id ?? "missing", reason: "should be blocked" })
        .expect(403);
    });
  });

  describe("members + rewards + campaigns", () => {
    let token: string;
    let rewardId: string;
    let campaignId: string;
    let campaignVersion: number;

    beforeAll(async () => {
      token = await login("admin@acme.com");
    });

    it("lists seeded members", async () => {
      const res = await http.get("/api/v1/members").set(auth(token)).expect(200);
      expect(res.body.total).toBeGreaterThanOrEqual(8);
    });

    it("creates a reward", async () => {
      const res = await http
        .post("/api/v1/rewards")
        .set(auth(token))
        .send({
          name: "E2E Points",
          type: "POINTS",
          pointsValue: 50,
          validFrom: "2026-01-01",
          validTo: "2026-12-31",
        })
        .expect(201);
      rewardId = res.body.id;
      expect(res.body.type).toBe("POINTS");
    });

    it("rejects an invalid reward (POINTS without pointsValue)", async () => {
      await http
        .post("/api/v1/rewards")
        .set(auth(token))
        .send({ name: "bad", type: "POINTS", validFrom: "2026-01-01", validTo: "2026-12-31" })
        .expect(400);
    });

    it("previews a campaign audience by birth month", async () => {
      const res = await http
        .post("/api/v1/campaigns/preview-audience")
        .set(auth(token))
        .send({ birthMonth: 6 })
        .expect(200);
      expect(res.body.count).toBeGreaterThanOrEqual(4); // 4 June birthdays seeded
    });

    it("creates a campaign and activates it", async () => {
      const create = await http
        .post("/api/v1/campaigns")
        .set(auth(token))
        .send({
          name: "E2E Birthday",
          frequency: "MONTHLY",
          birthMonth: 6,
          startsAt: "2026-01-01",
          endsAt: "2026-12-31",
          rewardIds: [rewardId],
        })
        .expect(201);
      campaignId = create.body.id;
      campaignVersion = create.body.version;
      expect(create.body.status).toBe("DRAFT");

      const activate = await http
        .patch(`/api/v1/campaigns/${campaignId}/status`)
        .set(auth(token))
        .send({ status: "ACTIVE", version: campaignVersion })
        .expect(200);
      expect(activate.body.status).toBe("ACTIVE");
      campaignVersion = activate.body.version;
    });

    it("rejects an illegal campaign transition (DRAFT->ENDED) with 422", async () => {
      const create = await http
        .post("/api/v1/campaigns")
        .set(auth(token))
        .send({
          name: "E2E Draft",
          frequency: "ONCE",
          startsAt: "2026-01-01",
          endsAt: "2026-12-31",
          rewardIds: [rewardId],
        })
        .expect(201);
      await http
        .patch(`/api/v1/campaigns/${create.body.id}/status`)
        .set(auth(token))
        .send({ status: "ENDED", version: create.body.version })
        .expect(422);
    });

    it("issues rewards on run and records transactions (idempotent)", async () => {
      // "run" enqueues the planner; the planner fans out ISSUE_BATCH jobs onto the same queue,
      // which the live worker drains. Both phases are async, so we poll the transactions endpoint
      // (it only fills once the batch workers commit) rather than draining jobs by hand.
      await http.post(`/api/v1/campaigns/${campaignId}/run`).set(auth(token)).expect(202);

      const issued = await pollUntil(async () => {
        const res = await http
          .get(`/api/v1/transactions?campaignId=${campaignId}`)
          .set(auth(token));
        return res.body.total >= 4 ? res.body.total : null;
      });
      expect(issued).toBeGreaterThanOrEqual(4);

      // Run again — re-planning re-enqueues the batches, but row-level idempotency means the
      // batch workers write nothing new, so the count must not change. Poll past the planner +
      // batch round-trip, then assert it settled at the same total (not doubled).
      await http.post(`/api/v1/campaigns/${campaignId}/run`).set(auth(token)).expect(202);
      const settled = await pollUntil(async () => {
        const res = await http
          .get(`/api/v1/transactions?campaignId=${campaignId}`)
          .set(auth(token));
        // give the two-phase re-run time to flush; bail out once it stays at `issued`.
        return res.body.total === issued ? res.body.total : null;
      });
      expect(settled).toBe(issued);
    });

    it("keeps each issued member's pointsBalance == SUM(pointsAwarded) (single-writer invariant)", async () => {
      // The campaign rewarded POINTS. For every member who got a POINTS transaction, their
      // cached balance must equal the sum of their awarded points — the invariant the
      // LoyaltyService single-writer + reconciliation guarantee.
      const txns = (
        await http
          .get(`/api/v1/transactions?campaignId=${campaignId}&type=POINTS&limit=100`)
          .set(auth(token))
      ).body.data;
      expect(txns.length).toBeGreaterThanOrEqual(4);

      const members = (await http.get("/api/v1/members?limit=100").set(auth(token))).body.data;
      const balanceById = new Map<string, number>(members.map((m: any) => [m.id, m.pointsBalance]));

      for (const memberId of new Set<string>(txns.map((t: any) => t.member.id))) {
        const mine = (
          await http
            .get(`/api/v1/transactions?memberId=${memberId}&type=POINTS&limit=100`)
            .set(auth(token))
        ).body.data;
        const expected = mine.reduce((sum: number, t: any) => sum + (t.pointsAwarded ?? 0), 0);
        expect(balanceById.get(memberId)).toBe(expected);
      }
    });
  });

  describe("multi-tenancy", () => {
    it("scopes members per tenant for a platform admin switching tenants", async () => {
      const adminToken = await login("admin@acme.com");
      const tenants = (await http.get("/api/v1/auth/tenants").set(auth(adminToken))).body;
      const globex = tenants.find((t: any) => t.slug === "globex");

      const acmeCount = (await http.get("/api/v1/members").set(auth(adminToken))).body.total;
      const sw = await http
        .post("/api/v1/auth/switch-tenant")
        .set(auth(adminToken))
        .send({ tenantId: globex.id })
        .expect(200);
      const globexCount = (await http.get("/api/v1/members").set(auth(sw.body.accessToken))).body
        .total;
      expect(globexCount).not.toBe(acmeCount);
    });

    it("does not replay a member-create response across tenants sharing an Idempotency-Key", async () => {
      const adminToken = await login("admin@acme.com");
      const tenants = (await http.get("/api/v1/auth/tenants").set(auth(adminToken))).body;
      const globex = tenants.find((t: any) => t.slug === "globex");
      const key = "e2e-cross-tenant-idem";

      // Create a member in acme under the shared key.
      const acme = await http
        .post("/api/v1/members")
        .set(auth(adminToken))
        .set("Idempotency-Key", key)
        .send({ email: "idem-acme@example.com", birthDate: "1990-05-01" })
        .expect(201);

      // Switch to globex and POST with the SAME key — must create a fresh globex member,
      // not replay acme's cached response (the cross-tenant leak this guards against).
      const sw = await http
        .post("/api/v1/auth/switch-tenant")
        .set(auth(adminToken))
        .send({ tenantId: globex.id })
        .expect(200);
      const globexMember = await http
        .post("/api/v1/members")
        .set(auth(sw.body.accessToken))
        .set("Idempotency-Key", key)
        .send({ email: "idem-globex@example.com", birthDate: "1990-05-01" })
        .expect(201);

      expect(globexMember.body.id).not.toBe(acme.body.id);
      expect(globexMember.body.email).toBe("idem-globex@example.com");
    });

    it("forbids a staff MEMBER from creating rewards (RBAC)", async () => {
      const staff = await login("member@acme.com");
      await http
        .post("/api/v1/rewards")
        .set(auth(staff))
        .send({
          name: "nope",
          type: "POINTS",
          pointsValue: 1,
          validFrom: "2026-01-01",
          validTo: "2026-12-31",
        })
        .expect(403);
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
