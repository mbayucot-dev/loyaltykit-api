import { Injectable, Logger } from "@nestjs/common";
import { AuditAction } from "@/generated/prisma/client";
import { PrismaService } from "@/prisma/prisma.service";
import { TenantService } from "@/common/cls/tenant.service";

type AuditEntry = {
  entity: string;
  entityId: string;
  action: AuditAction;
  changes?: unknown;
  // Override the tenant the entry is attributed to. Needed for cross-tenant platform-admin
  // actions (e.g. tenant delete/restore) where the caller's context isn't the target tenant.
  tenantId?: string;
};

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantService,
  ) {}

  // Best-effort: an audit write must never break the operation it records.
  async record(entry: AuditEntry): Promise<void> {
    const ctx = this.tenant.get();
    try {
      await this.prisma.auditLog.create({
        data: {
          entity: entry.entity,
          entityId: entry.entityId,
          action: entry.action,
          actorId: ctx?.userId,
          tenantId: entry.tenantId ?? ctx?.tenantId,
          changes: (entry.changes ?? undefined) as never,
        },
      });
    } catch (e) {
      this.logger.warn(`audit write failed for ${entry.entity}#${entry.entityId}: ${e}`);
    }
  }

  // History for one record (newest first), tenant-scoped.
  list(entity: string, entityId: string) {
    const { tenantId } = this.tenant.require();
    return this.prisma.auditLog.findMany({
      where: { tenantId, entity, entityId },
      orderBy: { createdAt: "desc" },
      take: 100,
    });
  }
}
