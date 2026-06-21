import { Injectable } from "@nestjs/common";
import { AuditAction, Role } from "@/generated/prisma/client";
import { PrismaService } from "@/prisma/prisma.service";
import { TenantService } from "@/common/cls/tenant.service";
import { CacheService } from "@/cache/cache.service";
import { AuditService } from "@/audit/audit.service";
import { NotFoundError } from "@/common/errors/domain.error";
import { ACTIONS, SUBJECTS, grantsCacheNs } from "@/casl/ability.factory";
import type { UpdateRoleDto } from "./dto/update-role.dto";
import type { SetGrantsDto } from "./dto/set-grants.dto";

@Injectable()
export class StaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantService,
    private readonly cache: CacheService,
    private readonly audit: AuditService,
  ) {}

  /** Staff users in the tenant with their role + per-user permission overrides. */
  listStaff() {
    const { tenantId } = this.tenant.require();
    return this.prisma.user.findMany({
      where: { tenantId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        isPlatformAdmin: true,
        permissionGrants: { select: { action: true, subject: true, effect: true } },
      },
      orderBy: [{ role: "asc" }, { email: "asc" }],
    });
  }

  async updateRole(userId: string, dto: UpdateRoleDto) {
    const { tenantId } = this.tenant.require();
    const user = await this.prisma.user.findFirst({ where: { id: userId, tenantId } });
    if (!user) throw new NotFoundError("Staff user not found");
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: { role: dto.role },
      select: { id: true, email: true, role: true },
    });
    // A role change rewrites the user's effective permissions — audit who changed it to what.
    await this.audit.record({
      entity: "User",
      entityId: userId,
      action: AuditAction.UPDATE,
      changes: { role: { from: user.role, to: dto.role } },
    });
    return updated;
  }

  /** Replace a user's per-user grants with the supplied set (allow/deny overrides). */
  async setGrants(userId: string, dto: SetGrantsDto) {
    const { tenantId } = this.tenant.require();
    const user = await this.prisma.user.findFirst({ where: { id: userId, tenantId } });
    if (!user) throw new NotFoundError("Staff user not found");

    // Reads and writes are tenant-scoped so grant state is bound to the tenant, not just the
    // globally-unique userId.
    await this.tenant.withTenantTx(this.prisma, async (tx) => {
      await tx.permissionGrant.deleteMany({ where: { userId, tenantId } });
      if (dto.grants.length) {
        await tx.permissionGrant.createMany({
          data: dto.grants.map((g) => ({
            tenantId,
            userId,
            action: g.action,
            subject: g.subject,
            effect: g.effect,
          })),
          skipDuplicates: true,
        });
      }
    });
    await this.cache.invalidate(grantsCacheNs(userId)); // PoliciesGuard re-reads on next request
    // Audit the new permission set — grant changes are privileged and must be attributable.
    await this.audit.record({
      entity: "User",
      entityId: userId,
      action: AuditAction.UPDATE,
      changes: { grants: dto.grants },
    });
    return this.prisma.permissionGrant.findMany({
      where: { userId, tenantId },
      select: { action: true, subject: true, effect: true },
    });
  }

  /** The available actions × subjects + roles the UI renders as the permission matrix. */
  catalog() {
    return { actions: ACTIONS, subjects: SUBJECTS, roles: Object.values(Role) };
  }
}
