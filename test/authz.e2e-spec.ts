import { INestApplication, VersioningType } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "@/app.module";

/**
 * Authorization-as-policy suite: proves authz is a product policy, not just "a guard exists".
 *   1. Negative matrix  — a role lacking permission is rejected (403); a permitted role succeeds.
 *   2. Tenant isolation — tenant A cannot read/update/delete tenant B's data (404/empty under RLS).
 *   3. Audit trail      — privileged actions (impersonation, tenant delete/restore, grant changes)
 *                          write attributable audit rows.
 *
 * Runs against the real app + Docker Postgres/Redis with the seeded Acme + Globex tenants.
 * Run the stack first: `make dev-up`. Jest globalSetup resets the local test DB, migrates, and seeds.
 */
describe("Authorization policy (e2e)", () => {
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

  // Seeded principals: acme admin is the only platform admin; globex user is a tenant ADMIN
  // (not platform). manager/member are non-elevated acme staff used for the negative matrix.
  let acmeAdmin: string; // ADMIN + isPlatformAdmin
  let acmeManager: string; // MANAGER
  let acmeMember: string; // MEMBER (read-only staff)
  let globexAdmin: string; // ADMIN, NOT platform admin

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();
    http = request(app.getHttpServer());

    [acmeAdmin, acmeManager, acmeMember, globexAdmin] = await Promise.all([
      login("admin@acme.com"),
      login("manager@acme.com"),
      login("member@acme.com"),
      login("user@globex.com"),
    ]);
  });

  afterAll(async () => {
    await app.close();
  });

  // --- 1. Negative authz matrix ---------------------------------------------------------------
  // For each resource area, a role lacking the CASL ability is rejected (403) and a permitted
  // role succeeds. We focus on the NEGATIVE cases; happy paths live in app.e2e-spec.ts.
  describe("negative authz matrix", () => {
    // The acme MEMBER role is read-only on the domain (CASL: can read, cannot manage). Every
    // write on the core resources must 403; the corresponding read must still 200.
    describe("staff MEMBER is read-only on the domain", () => {
      it("CANNOT create a member (403) but CAN list members (200)", async () => {
        await http
          .post("/api/v1/members")
          .set(auth(acmeMember))
          .send({ email: "blocked@example.com", birthDate: "1990-01-01" })
          .expect(403);
        await http.get("/api/v1/members").set(auth(acmeMember)).expect(200);
      });

      it("CANNOT create a reward (403) but CAN list rewards (200)", async () => {
        await http
          .post("/api/v1/rewards")
          .set(auth(acmeMember))
          .send({
            name: "nope",
            type: "POINTS",
            pointsValue: 1,
            validFrom: "2026-01-01",
            validTo: "2026-12-31",
          })
          .expect(403);
        await http.get("/api/v1/rewards").set(auth(acmeMember)).expect(200);
      });

      it("CANNOT create a campaign (403) but CAN list campaigns (200)", async () => {
        await http
          .post("/api/v1/campaigns")
          .set(auth(acmeMember))
          .send({
            name: "nope",
            frequency: "ONCE",
            startsAt: "2026-01-01",
            endsAt: "2026-12-31",
            rewardIds: [],
          })
          .expect(403);
        await http.get("/api/v1/campaigns").set(auth(acmeMember)).expect(200);
      });

      it("CAN read transactions (200) — read is the only thing MEMBER may do there", async () => {
        await http.get("/api/v1/transactions").set(auth(acmeMember)).expect(200);
      });
    });

    // The acme MANAGER role manages Member/Reward/Campaign but only READs User. Staff management
    // requires `manage User`, so every /staff route must 403 for a MANAGER and succeed for ADMIN.
    describe("staff administration requires `manage User`", () => {
      it("MEMBER cannot list staff (403)", async () => {
        await http.get("/api/v1/staff").set(auth(acmeMember)).expect(403);
      });

      it("MANAGER cannot list staff (403) — can read User but not manage it", async () => {
        await http.get("/api/v1/staff").set(auth(acmeManager)).expect(403);
      });

      it("MANAGER cannot read the staff catalog (403)", async () => {
        await http.get("/api/v1/staff/catalog").set(auth(acmeManager)).expect(403);
      });

      it("ADMIN can list staff (200)", async () => {
        await http.get("/api/v1/staff").set(auth(acmeAdmin)).expect(200);
      });
    });

    // Tenant settings: PATCH is @Roles(ADMIN); a MANAGER is rejected at the RolesGuard.
    describe("tenant settings require ADMIN", () => {
      it("MANAGER cannot update the tenant (403)", async () => {
        await http
          .patch("/api/v1/tenants/me")
          .set(auth(acmeManager))
          .send({ name: "Renamed" })
          .expect(403);
      });

      it("MEMBER cannot update the tenant (403)", async () => {
        await http
          .patch("/api/v1/tenants/me")
          .set(auth(acmeMember))
          .send({ name: "Renamed" })
          .expect(403);
      });
    });

    // Impersonation is platform-admin-only. A non-ADMIN role is stopped at the RolesGuard;
    // a tenant ADMIN who is not a platform admin is stopped by the service (both → 403).
    describe("impersonation is platform-admin-only", () => {
      it("MANAGER cannot reach impersonate (403, blocked by @Roles(ADMIN))", async () => {
        await http
          .post("/api/v1/auth/impersonate")
          .set(auth(acmeManager))
          .send({ userId: "anyone", reason: "blocked" })
          .expect(403);
      });

      it("MEMBER cannot reach impersonate (403)", async () => {
        await http
          .post("/api/v1/auth/impersonate")
          .set(auth(acmeMember))
          .send({ userId: "anyone", reason: "blocked" })
          .expect(403);
      });

      it("tenant ADMIN without platform-admin cannot impersonate (403, blocked by the service)", async () => {
        const users = (await http.get("/api/v1/auth/users").set(auth(globexAdmin))).body;
        const target = users.find((u: any) => u.email !== "user@globex.com");
        await http
          .post("/api/v1/auth/impersonate")
          .set(auth(globexAdmin))
          .send({ userId: target?.id ?? "missing", reason: "should be blocked" })
          .expect(403);
      });
    });

    // Tenant lifecycle (delete/restore) is gated by the PlatformAdminGuard at the controller.
    describe("tenant delete/restore is platform-admin-only", () => {
      it("tenant ADMIN cannot delete a tenant (403)", async () => {
        const mine = (await http.get("/api/v1/tenants/me").set(auth(globexAdmin))).body;
        await http.delete(`/api/v1/tenants/${mine.id}`).set(auth(globexAdmin)).expect(403);
      });

      it("MANAGER cannot restore a tenant (403)", async () => {
        await http.post("/api/v1/tenants/any-id/restore").set(auth(acmeManager)).expect(403);
      });
    });

    // Auth admin surface: listing users / listing all tenants is ADMIN / platform-admin gated.
    describe("auth admin surface", () => {
      it("MEMBER cannot list tenant users (403)", async () => {
        await http.get("/api/v1/auth/users").set(auth(acmeMember)).expect(403);
      });

      it("MANAGER cannot list tenant users (403, @Roles(ADMIN))", async () => {
        await http.get("/api/v1/auth/users").set(auth(acmeManager)).expect(403);
      });

      it("non-platform-admin cannot switch tenants (403)", async () => {
        const tenants = (await http.get("/api/v1/auth/tenants").set(auth(globexAdmin))).body;
        await http
          .post("/api/v1/auth/switch-tenant")
          .set(auth(globexAdmin))
          .send({ tenantId: tenants[0]?.id ?? "missing" })
          .expect(403);
      });
    });

    // A per-user DENY grant must override the role baseline (DENY wins). Apply one to the acme
    // MANAGER (who normally manages Members), then prove the write is blocked, then clean up.
    describe("per-user DENY grant overrides the role baseline", () => {
      let managerId: string;

      it("a DENY(create, Member) on a MANAGER blocks member creation (403) and reverts when cleared", async () => {
        const staff = (await http.get("/api/v1/staff").set(auth(acmeAdmin)).expect(200)).body;
        managerId = staff.find((s: any) => s.email === "manager@acme.com").id;

        // Baseline: MANAGER can create a member.
        await http
          .post("/api/v1/members")
          .set(auth(acmeManager))
          .send({ email: `grant-baseline-${Date.now()}@example.com`, birthDate: "1990-01-01" })
          .expect(201);

        // Apply DENY → next request rebuilds the ability and is rejected.
        await http
          .put(`/api/v1/staff/${managerId}/grants`)
          .set(auth(acmeAdmin))
          .send({ grants: [{ action: "create", subject: "Member", effect: "DENY" }] })
          .expect(200);
        await http
          .post("/api/v1/members")
          .set(auth(acmeManager))
          .send({ email: `grant-denied-${Date.now()}@example.com`, birthDate: "1990-01-01" })
          .expect(403);

        // Clear the grant → MANAGER regains the ability.
        await http
          .put(`/api/v1/staff/${managerId}/grants`)
          .set(auth(acmeAdmin))
          .send({ grants: [] })
          .expect(200);
        await http
          .post("/api/v1/members")
          .set(auth(acmeManager))
          .send({ email: `grant-restored-${Date.now()}@example.com`, birthDate: "1990-01-01" })
          .expect(201);
      });
    });
  });

  // --- 2. Tenant isolation --------------------------------------------------------------------
  // Tenant A (acme) must not be able to read/update/delete tenant B (globex) data and vice
  // versa. The service tenant-scopes every query and RLS fails closed, so a cross-tenant id is
  // a 404 (not found in MY tenant); a cross-tenant filter returns an empty page.
  describe("tenant isolation (acme <-> globex)", () => {
    let globexMemberId: string;
    let globexRewardId: string;
    let globexCampaignId: string;
    let acmeMemberId: string;

    beforeAll(async () => {
      // Switch the platform admin into globex to mint ids that belong to the OTHER tenant.
      const tenants = (await http.get("/api/v1/auth/tenants").set(auth(acmeAdmin))).body;
      const globex = tenants.find((t: any) => t.slug === "globex");
      const gx = (
        await http
          .post("/api/v1/auth/switch-tenant")
          .set(auth(acmeAdmin))
          .send({ tenantId: globex.id })
      ).body.accessToken as string;

      globexMemberId = (
        await http
          .post("/api/v1/members")
          .set(auth(gx))
          .send({ email: `iso-gx-${Date.now()}@example.com`, birthDate: "1991-02-02" })
      ).body.id;
      globexRewardId = (
        await http.post("/api/v1/rewards").set(auth(gx)).send({
          name: "GX Reward",
          type: "POINTS",
          pointsValue: 5,
          validFrom: "2026-01-01",
          validTo: "2026-12-31",
        })
      ).body.id;
      globexCampaignId = (
        await http
          .post("/api/v1/campaigns")
          .set(auth(gx))
          .send({
            name: "GX Campaign",
            frequency: "ONCE",
            startsAt: "2026-01-01",
            endsAt: "2026-12-31",
            rewardIds: [globexRewardId],
          })
      ).body.id;

      // And one acme member id to attempt the reverse direction.
      acmeMemberId = (
        await http
          .post("/api/v1/members")
          .set(auth(acmeAdmin))
          .send({ email: `iso-acme-${Date.now()}@example.com`, birthDate: "1992-03-03" })
      ).body.id;
    });

    describe("members", () => {
      it("acme cannot update a globex member (404)", async () => {
        await http
          .patch(`/api/v1/members/${globexMemberId}`)
          .set(auth(acmeAdmin))
          .send({ firstName: "Hacked" })
          .expect(404);
      });

      it("acme cannot delete a globex member (404)", async () => {
        await http.delete(`/api/v1/members/${globexMemberId}`).set(auth(acmeAdmin)).expect(404);
      });

      it("a globex member never appears in acme's member list (RLS scope)", async () => {
        const res = await http.get("/api/v1/members?limit=100").set(auth(acmeAdmin)).expect(200);
        expect(res.body.data.some((m: any) => m.id === globexMemberId)).toBe(false);
      });
    });

    describe("rewards", () => {
      it("acme cannot update a globex reward (404)", async () => {
        await http
          .patch(`/api/v1/rewards/${globexRewardId}`)
          .set(auth(acmeAdmin))
          .send({ name: "Hacked", version: 0 })
          .expect(404);
      });

      it("acme cannot delete a globex reward (404)", async () => {
        await http.delete(`/api/v1/rewards/${globexRewardId}`).set(auth(acmeAdmin)).expect(404);
      });

      it("a globex reward never appears in acme's reward list (RLS scope)", async () => {
        const res = await http.get("/api/v1/rewards?limit=100").set(auth(acmeAdmin)).expect(200);
        expect(res.body.data.some((r: any) => r.id === globexRewardId)).toBe(false);
      });
    });

    describe("campaigns", () => {
      it("acme cannot read a globex campaign by id (404)", async () => {
        await http.get(`/api/v1/campaigns/${globexCampaignId}`).set(auth(acmeAdmin)).expect(404);
      });

      it("acme cannot update a globex campaign (404)", async () => {
        await http
          .patch(`/api/v1/campaigns/${globexCampaignId}`)
          .set(auth(acmeAdmin))
          .send({ name: "Hacked", version: 0 })
          .expect(404);
      });

      it("acme cannot delete a globex campaign (404)", async () => {
        await http.delete(`/api/v1/campaigns/${globexCampaignId}`).set(auth(acmeAdmin)).expect(404);
      });
    });

    describe("transactions", () => {
      it("filtering acme's transactions by a globex memberId returns an empty page (no leak)", async () => {
        const res = await http
          .get(`/api/v1/transactions?memberId=${globexMemberId}`)
          .set(auth(acmeAdmin))
          .expect(200);
        expect(res.body.total).toBe(0);
        expect(res.body.data).toHaveLength(0);
      });

      it("filtering acme's transactions by a globex campaignId returns an empty page (no leak)", async () => {
        const res = await http
          .get(`/api/v1/transactions?campaignId=${globexCampaignId}`)
          .set(auth(acmeAdmin))
          .expect(200);
        expect(res.body.total).toBe(0);
      });
    });

    describe("grants", () => {
      it("globex admin cannot set grants on an acme user (404 — not in this tenant)", async () => {
        const acmeUsers = (await http.get("/api/v1/auth/users").set(auth(acmeAdmin))).body;
        const acmeManagerUserId = acmeUsers.find((u: any) => u.email === "manager@acme.com").id;
        await http
          .put(`/api/v1/staff/${acmeManagerUserId}/grants`)
          .set(auth(globexAdmin))
          .send({ grants: [{ action: "manage", subject: "Member", effect: "ALLOW" }] })
          .expect(404);
      });

      it("globex admin cannot change the role of an acme user (404)", async () => {
        const acmeUsers = (await http.get("/api/v1/auth/users").set(auth(acmeAdmin))).body;
        const acmeManagerUserId = acmeUsers.find((u: any) => u.email === "manager@acme.com").id;
        await http
          .patch(`/api/v1/staff/${acmeManagerUserId}/role`)
          .set(auth(globexAdmin))
          .send({ role: "ADMIN" })
          .expect(404);
      });

      it("acme's reverse direction holds: globex cannot touch the acme member either (404)", async () => {
        await http
          .patch(`/api/v1/members/${acmeMemberId}`)
          .set(auth(globexAdmin))
          .send({ firstName: "Hacked" })
          .expect(404);
      });
    });
  });

  // --- 3. Privileged-action audit trail -------------------------------------------------------
  // Every privileged action must leave an attributable audit row. We read them back through the
  // tenant-scoped /audit endpoint (ADMIN/MANAGER only) in the tenant they're attributed to.
  describe("privileged-action audit trail", () => {
    const auditFor = async (token: string, entity: string, entityId: string) =>
      (
        await http
          .get(`/api/v1/audit?entity=${entity}&entityId=${entityId}`)
          .set(auth(token))
          .expect(200)
      ).body;

    it("impersonation writes a User audit row carrying the actor + reason", async () => {
      const users = (await http.get("/api/v1/auth/users").set(auth(acmeAdmin))).body;
      const target = users.find((u: any) => u.email === "member@acme.com");
      const reason = `audit-trail support ${Date.now()}`;

      await http
        .post("/api/v1/auth/impersonate")
        .set(auth(acmeAdmin))
        .send({ userId: target.id, reason })
        .expect(200);

      const log = await auditFor(acmeAdmin, "User", target.id);
      const entry = log.find((e: any) => e.changes?.impersonation?.reason === reason);
      expect(entry).toBeDefined();
      expect(entry.action).toBe("UPDATE");
      expect(entry.changes.impersonation.actorEmail).toBe("admin@acme.com");
    });

    it("a staff grant change writes a User audit row with the new grant set", async () => {
      const staff = (await http.get("/api/v1/staff").set(auth(acmeAdmin)).expect(200)).body;
      const memberStaffId = staff.find((s: any) => s.email === "member@acme.com").id;
      const grants = [{ action: "update", subject: "Reward", effect: "ALLOW" }];

      await http
        .put(`/api/v1/staff/${memberStaffId}/grants`)
        .set(auth(acmeAdmin))
        .send({ grants })
        .expect(200);

      const log = await auditFor(acmeAdmin, "User", memberStaffId);
      const entry = log.find(
        (e: any) =>
          Array.isArray(e.changes?.grants) &&
          e.changes.grants.length === 1 &&
          e.changes.grants[0].subject === "Reward",
      );
      expect(entry).toBeDefined();
      expect(entry.action).toBe("UPDATE");

      // Clean up so we don't leave a stray ALLOW on the shared seed user.
      await http
        .put(`/api/v1/staff/${memberStaffId}/grants`)
        .set(auth(acmeAdmin))
        .send({ grants: [] })
        .expect(200);
    });

    it("a staff role change writes a User audit row with before/after", async () => {
      const staff = (await http.get("/api/v1/staff").set(auth(acmeAdmin)).expect(200)).body;
      const memberStaffId = staff.find((s: any) => s.email === "member@acme.com").id;

      // MEMBER -> MANAGER, then revert (keeps the negative-matrix assumptions intact).
      await http
        .patch(`/api/v1/staff/${memberStaffId}/role`)
        .set(auth(acmeAdmin))
        .send({ role: "MANAGER" })
        .expect(200);
      await http
        .patch(`/api/v1/staff/${memberStaffId}/role`)
        .set(auth(acmeAdmin))
        .send({ role: "MEMBER" })
        .expect(200);

      const log = await auditFor(acmeAdmin, "User", memberStaffId);
      const entry = log.find(
        (e: any) => e.changes?.role?.from === "MEMBER" && e.changes?.role?.to === "MANAGER",
      );
      expect(entry).toBeDefined();
      expect(entry.action).toBe("UPDATE");
    });

    it("tenant delete then restore writes DELETE + RESTORE rows attributed to the TARGET tenant", async () => {
      // Stand up a throwaway tenant via public signup so we never disable a seeded login.
      const slug = `audit-victim-${Date.now()}`;
      const reg = await http
        .post("/api/v1/auth/register")
        .send({
          email: `${slug}@example.com`,
          password: "password123",
          name: "Victim",
          tenantSlug: slug,
        })
        .expect(201);
      const victimTenantId = reg.body.user.tenantId as string;

      // Platform admin soft-deletes then restores it.
      await http.delete(`/api/v1/tenants/${victimTenantId}`).set(auth(acmeAdmin)).expect(204);
      await http.post(`/api/v1/tenants/${victimTenantId}/restore`).set(auth(acmeAdmin)).expect(200);

      // The rows are attributed to the victim tenant — read them from WITHIN that tenant's
      // context (the platform admin switches in, becoming ADMIN there). This proves the
      // cross-tenant attribution: the audit query is tenant-scoped, so the rows only surface
      // when the reader is in the victim tenant, not the actor's home tenant.
      const inVictim = (
        await http
          .post("/api/v1/auth/switch-tenant")
          .set(auth(acmeAdmin))
          .send({ tenantId: victimTenantId })
          .expect(200)
      ).body.accessToken as string;
      const log = await auditFor(inVictim, "Tenant", victimTenantId);
      const actions = log.map((e: any) => e.action);
      expect(actions).toContain("DELETE");
      expect(actions).toContain("RESTORE");
      log.forEach((e: any) => expect(e.tenantId).toBe(victimTenantId));

      // And the rows do NOT leak into the actor's home (acme) tenant — confirming attribution
      // is to the TARGET, not the caller's context.
      const fromAcme = await auditFor(acmeAdmin, "Tenant", victimTenantId);
      expect(fromAcme).toHaveLength(0);
    });
  });
});
