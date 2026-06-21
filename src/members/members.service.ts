import { Injectable } from "@nestjs/common";
import { AuditAction, Prisma } from "@/generated/prisma/client";
import { PrismaService } from "@/prisma/prisma.service";
import { TenantService } from "@/common/cls/tenant.service";
import { AuditService } from "@/audit/audit.service";
import { ConflictError, NotFoundError } from "@/common/errors/domain.error";
import { refCode, REF_PREFIX } from "@/common/ref-code";
import { parsePage, parseLimit, parseSort } from "@/common/list-params";
import type { CreateMemberDto } from "./dto/create-member.dto";
import type { UpdateMemberDto } from "./dto/update-member.dto";

const MEMBER_SORTABLE = ["email", "firstName", "lastName", "pointsBalance", "createdAt"] as const;

@Injectable()
export class MembersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantService,
    private readonly audit: AuditService,
  ) {}

  async findAll(page = 1, limit = 20, search?: string, sort?: string, dir?: string) {
    // Offset pagination is intentional: the UI's bounded page/limit/total contract depends on
    // it. True keyset would be cheaper at depth but needs a coordinated frontend change.
    page = parsePage(page);
    limit = parseLimit(limit);
    const { tenantId } = this.tenant.require();
    const orderBy = parseSort(sort, dir, MEMBER_SORTABLE, { createdAt: "desc" });
    const where: Prisma.MemberWhereInput = {
      tenantId,
      deletedAt: null,
      ...(search && {
        OR: [
          { email: { contains: search, mode: "insensitive" } },
          { firstName: { contains: search, mode: "insensitive" } },
          { lastName: { contains: search, mode: "insensitive" } },
        ],
      }),
    };

    // Sequential (not $transaction array) so each query carries its own RLS tenant GUC.
    const data = await this.prisma.member.findMany({
      where,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
    });
    const total = await this.prisma.member.count({ where });
    return { data, total, page, limit };
  }

  async create(dto: CreateMemberDto) {
    const { tenantId } = this.tenant.require();
    const fields = {
      firstName: dto.firstName,
      lastName: dto.lastName,
      birthDate: dto.birthDate,
      birthMonth: monthOf(dto.birthDate),
    };

    // (tenantId, email) is unique. If a soft-deleted member already holds this email,
    // revive it rather than failing — keeps the constraint without a partial index.
    const existing = await this.prisma.member.findFirst({ where: { tenantId, email: dto.email } });
    if (existing && !existing.deletedAt) {
      throw new ConflictError("A member with this email already exists");
    }
    if (existing) {
      // Revive keeps the existing pointsBalance (its earned ledger is intact); we never
      // let create/revive set the balance — that's owned solely by issuance.
      const revived = await this.prisma.member.update({
        where: { id: existing.id },
        data: { ...fields, deletedAt: null },
      });
      await this.audit.record({
        entity: "Member",
        entityId: revived.id,
        action: AuditAction.RESTORE,
        changes: dto,
      });
      return revived;
    }
    const created = await this.prisma.member.create({
      data: { tenantId, refCode: refCode(REF_PREFIX.member), email: dto.email, ...fields },
    });
    await this.audit.record({
      entity: "Member",
      entityId: created.id,
      action: AuditAction.CREATE,
      changes: dto,
    });
    return created;
  }

  async update(id: string, dto: UpdateMemberDto) {
    const { tenantId } = this.tenant.require();
    await this.findOrThrow(id, tenantId);
    try {
      const updated = await this.prisma.member.update({
        where: { id },
        data: {
          ...dto,
          ...(dto.birthDate && { birthMonth: monthOf(dto.birthDate) }),
        },
      });
      await this.audit.record({
        entity: "Member",
        entityId: id,
        action: AuditAction.UPDATE,
        changes: dto,
      });
      return updated;
    } catch (e) {
      if (isUniqueViolation(e)) throw new ConflictError("A member with this email already exists");
      throw e;
    }
  }

  // Soft delete: preserves the member row (and their immutable reward ledger).
  async remove(id: string) {
    const { tenantId } = this.tenant.require();
    await this.findOrThrow(id, tenantId);
    await this.prisma.member.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.record({ entity: "Member", entityId: id, action: AuditAction.DELETE });
  }

  private async findOrThrow(id: string, tenantId: string) {
    const member = await this.prisma.member.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!member) throw new NotFoundError(`Member ${id} not found`);
    return member;
  }
}

// 1–12, computed in UTC so it matches how birthDate is stored.
function monthOf(d: Date): number {
  return d.getUTCMonth() + 1;
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}
