import { ConflictException, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService, type JwtSignOptions } from "@nestjs/jwt";
import { ConfigService } from "@nestjs/config";
import * as bcrypt from "bcrypt";
import { createHash, randomBytes } from "node:crypto";
import { AuditAction, Role } from "@/generated/prisma/client";
import { PrismaService } from "@/prisma/prisma.service";
import { AuditService } from "@/audit/audit.service";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/common/errors/domain.error";
import { refCode, REF_PREFIX } from "@/common/ref-code";
import type { AuthUser } from "./current-user.decorator";
import type { LoginDto } from "./dto/login.dto";
import type { RegisterDto } from "./dto/register.dto";

type Actor = { sub: string; email: string };

type SignInput = {
  id: string;
  email: string;
  tenantId: string;
  role: string;
  isPlatformAdmin: boolean;
  act?: Actor;
};

type DbUser = {
  id: string;
  email: string;
  name: string | null;
  role: string;
  tenantId: string;
  isPlatformAdmin: boolean;
};

// Refresh tokens live longer than access tokens; rotation limits the blast radius of theft.
const REFRESH_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// A token revoked within this window is treated as a concurrent-refresh loser (the SPA
// fired parallel requests as the access token expired) rather than a stolen-token reuse.
const REFRESH_REUSE_GRACE_MS = 15_000;

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  async login(dto: LoginDto) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      include: { tenant: { select: { deletedAt: true } } },
    });
    if (!user) throw new UnauthorizedException("Invalid credentials");

    const valid = await bcrypt.compare(dto.password, user.passwordHash);
    if (!valid) throw new UnauthorizedException("Invalid credentials");

    // Block access for users of a soft-deleted tenant.
    if (user.tenant.deletedAt) throw new UnauthorizedException("This account is no longer active");

    return this.issueSession(user);
  }

  async register(dto: RegisterDto) {
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing) throw new ConflictException("Email already in use");

    // Public signup creates a NEW tenant only. Joining an existing tenant requires an
    // invite/provisioning flow, so reject a slug that's already taken rather than silently
    // attaching the user to someone else's tenant.
    const slugTaken = await this.prisma.tenant.findUnique({ where: { slug: dto.tenantSlug } });
    if (slugTaken) throw new ConflictError("Tenant already exists");

    const tenant = await this.prisma.tenant.create({
      data: { slug: dto.tenantSlug, name: dto.tenantSlug, refCode: refCode(REF_PREFIX.tenant) },
    });

    const passwordHash = await bcrypt.hash(dto.password, 10);
    // The signup user owns the new tenant — make them its ADMIN, otherwise the tenant has no
    // one who can manage members/rewards/campaigns (the MEMBER default is read-only).
    const user = await this.prisma.user.create({
      data: {
        email: dto.email,
        passwordHash,
        name: dto.name,
        tenantId: tenant.id,
        role: Role.ADMIN,
      },
    });

    return this.issueSession(user);
  }

  // --- Exchange a valid refresh token for a fresh access token, rotating the refresh token ---
  async refresh(rawToken: string) {
    const tokenHash = this.hashToken(rawToken);
    const stored = await this.prisma.refreshToken.findUnique({ where: { tokenHash } });
    if (!stored) throw new UnauthorizedException("Invalid or expired refresh token");

    // Happy path: a live token rotates normally.
    if (!stored.revokedAt && stored.expiresAt > new Date()) {
      return this.rotateFrom(stored.tokenHash, stored.userId);
    }

    // Concurrency grace: a token revoked moments ago lost a rotation race (the SPA fired
    // parallel refreshes). Re-issue from the family's current active head instead of
    // forcing re-login. Outside the grace window this is treated as reuse and rejected.
    if (stored.revokedAt && Date.now() - stored.revokedAt.getTime() <= REFRESH_REUSE_GRACE_MS) {
      const head = await this.prisma.refreshToken.findFirst({
        where: { userId: stored.userId, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
      });
      if (head) return this.rotateFrom(head.tokenHash, head.userId);
    }

    throw new UnauthorizedException("Invalid or expired refresh token");
  }

  // Revoke `currentHash` and issue a fresh access + refresh pair, in one transaction.
  private async rotateFrom(currentHash: string, userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { tenant: { select: { deletedAt: true } } },
    });
    if (!user) throw new UnauthorizedException("Invalid refresh token");
    if (user.tenant.deletedAt) throw new UnauthorizedException("This account is no longer active");

    const next = randomBytes(32).toString("hex");
    const nextHash = this.hashToken(next);
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.refreshToken.create({
        data: { userId, tokenHash: nextHash, expiresAt: new Date(Date.now() + REFRESH_TTL_MS) },
      });
      await tx.refreshToken.updateMany({
        where: { tokenHash: currentHash, revokedAt: null },
        data: { revokedAt: new Date(), replacedBy: row.id },
      });
    });

    return { accessToken: this.sign(user), refreshToken: next, user: this.sanitize(user) };
  }

  // --- Revoke a refresh token (logout) ---
  async logout(rawToken: string) {
    const tokenHash = this.hashToken(rawToken);
    await this.prisma.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { success: true };
  }

  private async issueSession(user: DbUser) {
    const refreshToken = await this.createRefreshToken(user.id);
    return { accessToken: this.sign(user), refreshToken, user: this.sanitize(user) };
  }

  private async createRefreshToken(userId: string): Promise<string> {
    const raw = randomBytes(32).toString("hex");
    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash: this.hashToken(raw),
        expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
      },
    });
    return raw;
  }

  // Store only the hash — a DB leak then can't be replayed against the API.
  private hashToken(raw: string): string {
    return createHash("sha256").update(raw).digest("hex");
  }

  // --- Multi-tenant: list tenants the caller may access (excludes soft-deleted) ---
  async listTenants(caller: AuthUser) {
    const where = caller.isPlatformAdmin
      ? { deletedAt: null }
      : { id: caller.tenantId, deletedAt: null };
    return this.prisma.tenant.findMany({
      where,
      select: { id: true, name: true, slug: true },
      orderBy: { name: "asc" },
    });
  }

  // --- Multi-tenant: platform admin switches the active tenant ---
  async switchTenant(caller: AuthUser, tenantId: string) {
    if (!caller.isPlatformAdmin) {
      throw new ForbiddenError("Only platform admins can switch tenants");
    }
    const tenant = await this.prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant || tenant.deletedAt) throw new NotFoundError(`Tenant ${tenantId} not found`);

    const self = await this.prisma.user.findUnique({ where: { id: caller.id } });
    if (!self) throw new NotFoundError("User not found");

    // Act as ADMIN within the selected tenant; keep platform-admin power.
    const signed: SignInput = {
      id: self.id,
      email: self.email,
      tenantId: tenant.id,
      role: "ADMIN",
      isPlatformAdmin: true,
    };
    return {
      accessToken: this.sign(signed),
      user: { ...this.sanitize(self), tenantId: tenant.id, role: "ADMIN" },
    };
  }

  // --- List users in the caller's current tenant (impersonation picker) ---
  async listUsers(caller: AuthUser) {
    if (caller.role !== "ADMIN") {
      throw new ForbiddenError("Only admins can list users");
    }
    return this.prisma.user.findMany({
      where: { tenantId: caller.tenantId },
      select: { id: true, email: true, name: true, role: true },
      orderBy: { email: "asc" },
    });
  }

  // --- Impersonate a user in the caller's current tenant ---
  // Restricted to platform admins: tenant ADMINs can no longer impersonate their own users.
  async impersonate(caller: AuthUser, userId: string, reason: string) {
    if (!caller.isPlatformAdmin) {
      throw new ForbiddenError("Only platform admins can impersonate");
    }
    if (caller.act) {
      throw new ConflictError("Already impersonating — stop first");
    }
    if (userId === caller.id) {
      throw new ValidationError("Cannot impersonate yourself");
    }
    const target = await this.prisma.user.findFirst({
      where: { id: userId, tenantId: caller.tenantId },
    });
    if (!target) throw new NotFoundError("User not found in this tenant");

    // Record who impersonated whom and why. The actor/reason live in `changes` because the auth
    // controller has no TenantGuard, so CLS context (actorId/tenantId) isn't populated here.
    await this.audit.record({
      entity: "User",
      entityId: target.id,
      action: AuditAction.UPDATE,
      tenantId: caller.tenantId,
      changes: { impersonation: { actorId: caller.id, actorEmail: caller.email, reason } },
    });

    const act: Actor = { sub: caller.id, email: caller.email };
    const signed: SignInput = {
      id: target.id,
      email: target.email,
      tenantId: caller.tenantId,
      role: target.role,
      isPlatformAdmin: false,
      act,
    };
    // Shorter expiry than a normal login so a support session can't linger.
    const expiresIn = this.config.get("IMPERSONATION_TTL", "10m");
    return {
      accessToken: this.sign(signed, expiresIn),
      user: { ...this.sanitize(target), impersonating: true, actor: act },
    };
  }

  // --- Revert to the original actor ---
  async stopImpersonation(caller: AuthUser) {
    if (!caller.act) {
      throw new ForbiddenError("Not impersonating");
    }
    const actor = await this.prisma.user.findUnique({ where: { id: caller.act.sub } });
    if (!actor) throw new NotFoundError("Original user not found");

    return { accessToken: this.sign(actor), user: this.sanitize(actor) };
  }

  // `expiresIn` overrides the module-level default (used for short-lived impersonation tokens).
  private sign(u: SignInput | DbUser, expiresIn?: string): string {
    const payload: Record<string, unknown> = {
      sub: u.id,
      email: u.email,
      tenantId: u.tenantId,
      role: u.role,
      isPlatformAdmin: u.isPlatformAdmin,
    };
    if ("act" in u && u.act) payload.act = u.act;
    const opts = expiresIn ? ({ expiresIn } as JwtSignOptions) : undefined;
    return this.jwt.sign(payload, opts);
  }

  private sanitize(user: DbUser) {
    const { id, email, name, role, tenantId, isPlatformAdmin } = user;
    return { id, email, name, role, tenantId, isPlatformAdmin };
  }
}
