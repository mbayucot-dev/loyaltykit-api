import { Injectable } from "@nestjs/common";
import { AuditAction } from "@/generated/prisma/client";
import { PrismaService } from "@/prisma/prisma.service";
import { TenantService } from "@/common/cls/tenant.service";
import { AuditService } from "@/audit/audit.service";
import { ForbiddenError, NotFoundError } from "@/common/errors/domain.error";
import type { AuthUser } from "@/auth/current-user.decorator";
import type { UpdateTenantDto } from "./dto/update-tenant.dto";

const select = { id: true, name: true, slug: true, logoUrl: true };

@Injectable()
export class TenantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantService,
    private readonly audit: AuditService,
  ) {}

  getMine() {
    const { tenantId } = this.tenant.require();
    return this.prisma.tenant.findUnique({ where: { id: tenantId }, select });
  }

  async updateMine(dto: UpdateTenantDto) {
    const { tenantId } = this.tenant.require();
    const tenant = await this.prisma.tenant.update({ where: { id: tenantId }, data: dto, select });
    await this.audit.record({
      entity: "Tenant",
      entityId: tenantId,
      action: AuditAction.UPDATE,
      changes: dto,
    });
    return tenant;
  }

  // Soft delete — platform admins only. Keeps all data; revokes access (login is gated).
  async softDelete(caller: AuthUser, id: string) {
    if (!caller.isPlatformAdmin)
      throw new ForbiddenError("Only platform admins can delete tenants");
    const tenant = await this.prisma.tenant.findUnique({ where: { id } });
    if (!tenant || tenant.deletedAt) throw new NotFoundError(`Tenant ${id} not found`);
    await this.prisma.tenant.update({ where: { id }, data: { deletedAt: new Date() } });
    // Attribute to the TARGET tenant, not the platform admin's current context.
    await this.audit.record({
      entity: "Tenant",
      entityId: id,
      action: AuditAction.DELETE,
      tenantId: id,
    });
  }

  // Restore a soft-deleted tenant — platform admins only.
  async restore(caller: AuthUser, id: string) {
    if (!caller.isPlatformAdmin)
      throw new ForbiddenError("Only platform admins can restore tenants");
    const tenant = await this.prisma.tenant.findUnique({ where: { id } });
    if (!tenant || !tenant.deletedAt) throw new NotFoundError(`No soft-deleted tenant ${id}`);
    const restored = await this.prisma.tenant.update({
      where: { id },
      data: { deletedAt: null },
      select,
    });
    // Attribute to the TARGET tenant, not the platform admin's current context.
    await this.audit.record({
      entity: "Tenant",
      entityId: id,
      action: AuditAction.RESTORE,
      tenantId: id,
    });
    return restored;
  }
}
