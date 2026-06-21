import { Injectable } from "@nestjs/common";
import { AuditAction, Prisma } from "@/generated/prisma/client";
import { parseSort, parsePage, parseLimit } from "@/common/list-params";

const REWARD_SORTABLE = ["name", "type", "validTo", "createdAt"] as const;
import { PrismaService } from "@/prisma/prisma.service";
import { TenantService } from "@/common/cls/tenant.service";
import { CacheService } from "@/cache/cache.service";
import { AuditService } from "@/audit/audit.service";
import { ConflictError, NotFoundError } from "@/common/errors/domain.error";
import { refCode, REF_PREFIX } from "@/common/ref-code";
import type { CreateRewardDto } from "./dto/create-reward.dto";
import type { UpdateRewardDto } from "./dto/update-reward.dto";

@Injectable()
export class RewardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantService,
    private readonly cache: CacheService,
    private readonly audit: AuditService,
  ) {}

  // Rewards are read often (the campaign builder's picker) and change rarely → cache them.
  async findAll(page = 1, limit = 20, search?: string, sort?: string, dir?: string) {
    page = parsePage(page);
    limit = parseLimit(limit);
    const { tenantId } = this.tenant.require();
    const orderBy = parseSort(sort, dir, REWARD_SORTABLE, { createdAt: "desc" });
    const ns = `rewards:${tenantId}`;
    const ver = await this.cache.version(ns);
    const key = `${ns}:${ver}:${page}:${limit}:${search ?? ""}:${Object.entries(orderBy)[0].join(":")}`;

    type Page = { data: unknown[]; total: number; page: number; limit: number };
    const cached = await this.cache.get<Page>(key);
    if (cached) return cached;

    const where: Prisma.RewardWhereInput = {
      tenantId,
      deletedAt: null,
      ...(search && {
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { merchant: { contains: search, mode: "insensitive" } },
          { refCode: { contains: search, mode: "insensitive" } },
        ],
      }),
    };
    const data = await this.prisma.reward.findMany({
      where,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
    });
    const total = await this.prisma.reward.count({ where });
    const result = { data, total, page, limit };
    await this.cache.set(key, result, 30);
    return result;
  }

  async create(dto: CreateRewardDto) {
    const { tenantId } = this.tenant.require();
    const reward = await this.prisma.reward.create({
      data: { ...dto, tenantId, refCode: refCode(REF_PREFIX.reward) },
    });
    await this.cache.invalidate(`rewards:${tenantId}`);
    await this.audit.record({
      entity: "Reward",
      entityId: reward.id,
      action: AuditAction.CREATE,
      changes: dto,
    });
    return reward;
  }

  async update(id: string, dto: UpdateRewardDto) {
    const { tenantId } = this.tenant.require();
    await this.findOrThrow(id, tenantId);

    const { version, ...fields } = dto;
    const updated = await this.prisma.reward.updateMany({
      where: { id, tenantId, version, deletedAt: null },
      data: { ...fields, version: { increment: 1 } },
    });
    if (updated.count === 0) {
      throw new ConflictError("Reward was modified by another request — refresh and try again");
    }
    await this.cache.invalidate(`rewards:${tenantId}`);
    await this.audit.record({
      entity: "Reward",
      entityId: id,
      action: AuditAction.UPDATE,
      changes: fields,
    });
    return this.prisma.reward.findUnique({ where: { id } });
  }

  async remove(id: string) {
    const { tenantId } = this.tenant.require();
    await this.findOrThrow(id, tenantId);
    await this.prisma.reward.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.cache.invalidate(`rewards:${tenantId}`);
    await this.audit.record({ entity: "Reward", entityId: id, action: AuditAction.DELETE });
  }

  private async findOrThrow(id: string, tenantId: string) {
    const reward = await this.prisma.reward.findFirst({ where: { id, tenantId, deletedAt: null } });
    if (!reward) throw new NotFoundError(`Reward ${id} not found`);
    return reward;
  }
}
