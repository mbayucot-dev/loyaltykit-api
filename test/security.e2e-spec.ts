import { INestApplication, VersioningType } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { AppModule } from "@/app.module";

/**
 * Security regression suite — each test guards a specific production security property.
 * Run against the real app + Docker Postgres/Redis with the seeded Acme + Globex tenants.
 * Run the stack first: `make dev-up`. Jest globalSetup resets the local test DB, migrates, and seeds.
 */
describe("Security regressions (e2e)", () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let platformAdminToken: string;

  const loginRaw = async (email: string, password = "password123") =>
    http.post("/api/v1/auth/login").send({ email, password });
  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix("api");
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: "1" });
    await app.init();
    http = request(app.getHttpServer());
    platformAdminToken = (await loginRaw("admin@acme.com")).body.accessToken;
  });

  afterAll(() => app.close());

  // ---------------------------------------------------------------------------
  // 1. JWT revocation — existing tokens must fail after tenant soft-delete
  // ---------------------------------------------------------------------------
  describe("JWT token revocation on tenant soft-delete", () => {
    it("rejects an existing access token once its tenant is soft-deleted", async () => {
      const slug = `sec-jwt-${Date.now()}`;
      const reg = await http
        .post("/api/v1/auth/register")
        .send({
          email: `${slug}@example.com`,
          password: "password123",
          name: "Victim",
          tenantSlug: slug,
        })
        .expect(201);
      const victimToken = reg.body.accessToken as string;
      const victimTenantId = reg.body.user.tenantId as string;

      // Token is valid before soft-delete.
      await http.get("/api/v1/tenants/me").set(auth(victimToken)).expect(200);

      // Platform admin soft-deletes the tenant.
      await http
        .delete(`/api/v1/tenants/${victimTenantId}`)
        .set(auth(platformAdminToken))
        .expect(204);

      // JwtStrategy.validate() now checks tenant.deletedAt on every request — must 401.
      await http.get("/api/v1/tenants/me").set(auth(victimToken)).expect(401);
    });

    it("rejects a refresh token once its tenant is soft-deleted", async () => {
      const slug = `sec-refresh-${Date.now()}`;
      const reg = await http
        .post("/api/v1/auth/register")
        .send({
          email: `${slug}@example.com`,
          password: "password123",
          name: "Victim2",
          tenantSlug: slug,
        })
        .expect(201);
      const victimTenantId = reg.body.user.tenantId as string;

      // Refresh works before soft-delete (consumes first token, re-login for a fresh one).
      await http
        .post("/api/v1/auth/refresh")
        .send({ refreshToken: reg.body.refreshToken })
        .expect(200);
      const fresh = (await loginRaw(`${slug}@example.com`)).body.refreshToken as string;

      // Soft-delete.
      await http
        .delete(`/api/v1/tenants/${victimTenantId}`)
        .set(auth(platformAdminToken))
        .expect(204);

      // rotateFrom() checks tenant.deletedAt — must 401.
      await http.post("/api/v1/auth/refresh").send({ refreshToken: fresh }).expect(401);
    });
  });

  // ---------------------------------------------------------------------------
  // 2. Refresh token rotation
  // ---------------------------------------------------------------------------
  describe("refresh token rotation and revocation", () => {
    it("issues a new access+refresh pair and the new pair works", async () => {
      const slug = `sec-rot-${Date.now()}`;
      const reg = await http
        .post("/api/v1/auth/register")
        .send({
          email: `${slug}@example.com`,
          password: "password123",
          name: "Rotator",
          tenantSlug: slug,
        })
        .expect(201);

      const res = await http
        .post("/api/v1/auth/refresh")
        .send({ refreshToken: reg.body.refreshToken })
        .expect(200);
      expect(res.body.accessToken).toBeDefined();
      expect(res.body.refreshToken).toBeDefined();
      expect(res.body.refreshToken).not.toBe(reg.body.refreshToken);

      // New access token is functional.
      await http.get("/api/v1/tenants/me").set(auth(res.body.accessToken)).expect(200);
    });

    it("the old token still works within the concurrent-refresh grace window", async () => {
      // Simulates two SPA tabs firing a refresh at the same time: both should succeed within
      // the 15-second grace window rather than forcing a re-login on the slower tab.
      const slug = `sec-grace-${Date.now()}`;
      const reg = await http
        .post("/api/v1/auth/register")
        .send({
          email: `${slug}@example.com`,
          password: "password123",
          name: "Grace",
          tenantSlug: slug,
        })
        .expect(201);
      const originalToken = reg.body.refreshToken as string;

      // First rotation — revokes original, creates head.
      await http.post("/api/v1/auth/refresh").send({ refreshToken: originalToken }).expect(200);

      // Second use of the original within the grace window — must succeed (returns from head).
      const graceRes = await http
        .post("/api/v1/auth/refresh")
        .send({ refreshToken: originalToken })
        .expect(200);
      expect(graceRes.body.accessToken).toBeDefined();
    });

    it("rejects an unknown refresh token", async () => {
      await http
        .post("/api/v1/auth/refresh")
        .send({ refreshToken: "not-a-real-token-xyz" })
        .expect(401);
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Metrics endpoint protection
  // ---------------------------------------------------------------------------
  describe("Prometheus /metrics endpoint", () => {
    it("is accessible without a token when METRICS_TOKEN is not set (dev/test env)", async () => {
      // MetricsAuthMiddleware allows all requests when METRICS_TOKEN is unset.
      // Path: PrometheusController @ /metrics → /api/metrics with the global prefix.
      const res = await http.get("/api/metrics");
      expect(res.status).toBe(200);
      expect(res.text).toContain("# HELP");
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Tenant delete/restore requires platform-admin (PlatformAdminGuard at controller)
  // ---------------------------------------------------------------------------
  describe("tenant lifecycle is platform-admin-only", () => {
    it("rejects a non-platform-admin attempting to delete a tenant", async () => {
      const globexToken = (await loginRaw("user@globex.com")).body.accessToken as string;
      const tenants = (await http.get("/api/v1/auth/tenants").set(auth(platformAdminToken))).body;
      const globex = tenants.find((t: any) => t.slug === "globex");
      await http.delete(`/api/v1/tenants/${globex.id}`).set(auth(globexToken)).expect(403);
    });
  });
});
