import { Injectable } from "@nestjs/common";
import { AuditAction, CampaignStatus, Prisma } from "@/generated/prisma/client";
import { PrismaService } from "@/prisma/prisma.service";
import { TenantService } from "@/common/cls/tenant.service";
import { AuditService } from "@/audit/audit.service";
import { ConflictError, NotFoundError, ValidationError } from "@/common/errors/domain.error";
import { refCode, REF_PREFIX } from "@/common/ref-code";
import { parseSort, parsePage, parseLimit } from "@/common/list-params";
import { assertTransition } from "./campaign-state";

const CAMPAIGN_SORTABLE = [
  "name",
  "status",
  "frequency",
  "startsAt",
  "endsAt",
  "createdAt",
] as const;
import { audienceWhere } from "./audience";
import type { CreateCampaignDto } from "./dto/create-campaign.dto";
import type { UpdateCampaignDto } from "./dto/update-campaign.dto";
import type { PreviewAudienceDto } from "./dto/preview-audience.dto";

const withRewards = { rewards: { include: { reward: true } } };

@Injectable()
export class CampaignsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantService,
    private readonly audit: AuditService,
  ) {}

  async findAll(page = 1, limit = 20, search?: string, sort?: string, dir?: string) {
    page = parsePage(page);
    limit = parseLimit(limit);
    const { tenantId } = this.tenant.require();
    const orderBy = parseSort(sort, dir, CAMPAIGN_SORTABLE, { createdAt: "desc" });
    const where: Prisma.CampaignWhereInput = {
      tenantId,
      ...(search && {
        OR: [
          { name: { contains: search, mode: "insensitive" } },
          { refCode: { contains: search, mode: "insensitive" } },
        ],
      }),
    };
    const data = await this.prisma.campaign.findMany({
      where,
      include: withRewards,
      orderBy,
      skip: (page - 1) * limit,
      take: limit,
    });
    const total = await this.prisma.campaign.count({ where });
    return { data, total, page, limit };
  }

  async findOne(id: string) {
    const { tenantId } = this.tenant.require();
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, tenantId },
      include: withRewards,
    });
    if (!campaign) throw new NotFoundError(`Campaign ${id} not found`);
    return campaign;
  }

  async create(dto: CreateCampaignDto) {
    const { tenantId } = this.tenant.require();
    await this.assertRewardsExist(dto.rewardIds, tenantId);

    const { rewardIds, ...fields } = dto;
    const campaign = await this.prisma.campaign.create({
      data: {
        ...fields,
        tenantId,
        refCode: refCode(REF_PREFIX.campaign),
        rewards: { create: rewardIds.map((rewardId) => ({ rewardId })) },
      },
      include: withRewards,
    });
    await this.audit.record({
      entity: "Campaign",
      entityId: campaign.id,
      action: AuditAction.CREATE,
      changes: dto,
    });
    return campaign;
  }

  async update(id: string, dto: UpdateCampaignDto) {
    const { tenantId } = this.tenant.require();
    await this.findOne(id);

    const { version, rewardIds, ...fields } = dto;
    if (rewardIds) await this.assertRewardsExist(rewardIds, tenantId);

    // Optimistic lock + reward re-link in one transaction (RLS GUC set on the tx connection).
    const result = await this.tenant.withTenantTx(this.prisma, async (tx) => {
      const locked = await tx.campaign.updateMany({
        where: { id, tenantId, version },
        data: { ...fields, version: { increment: 1 } },
      });
      if (locked.count === 0) {
        throw new ConflictError("Campaign was modified by another request — refresh and try again");
      }
      if (rewardIds) {
        await tx.campaignReward.deleteMany({ where: { campaignId: id } });
        await tx.campaignReward.createMany({
          data: rewardIds.map((rewardId) => ({ campaignId: id, rewardId })),
        });
      }
      return tx.campaign.findUnique({ where: { id }, include: withRewards });
    });
    await this.audit.record({
      entity: "Campaign",
      entityId: id,
      action: AuditAction.UPDATE,
      changes: { ...fields, ...(rewardIds && { rewardIds }) },
    });
    return result;
  }

  async updateStatus(id: string, status: CampaignStatus, version: number) {
    const { tenantId } = this.tenant.require();
    const campaign = await this.findOne(id);
    assertTransition(campaign.status, status);

    const updated = await this.prisma.campaign.updateMany({
      where: { id, tenantId, version },
      data: { status, version: { increment: 1 } },
    });
    if (updated.count === 0) {
      throw new ConflictError("Campaign was modified by another request — refresh and try again");
    }
    await this.audit.record({
      entity: "Campaign",
      entityId: id,
      action: AuditAction.UPDATE,
      changes: { status },
    });
    return this.prisma.campaign.findUnique({ where: { id }, include: withRewards });
  }

  async remove(id: string) {
    await this.findOne(id);
    try {
      await this.prisma.campaign.delete({ where: { id } });
    } catch (e) {
      // FK restrict: the campaign has issued rewards (immutable ledger) — end it instead.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2003") {
        throw new ConflictError("Cannot delete a campaign with issued rewards — end it instead");
      }
      throw e;
    }
    await this.audit.record({ entity: "Campaign", entityId: id, action: AuditAction.DELETE });
  }

  // Count + sample of members matching the given filters, scoped to the tenant.
  async previewAudience(filter: PreviewAudienceDto) {
    const { tenantId } = this.tenant.require();
    const where = audienceWhere(tenantId, filter, new Date());
    const count = await this.prisma.member.count({ where });
    const sample = await this.prisma.member.findMany({
      where,
      select: { id: true, email: true, firstName: true, lastName: true, birthDate: true },
      take: 5,
      orderBy: { createdAt: "desc" },
    });
    return { count, sample };
  }

  private async assertRewardsExist(rewardIds: string[], tenantId: string) {
    const found = await this.prisma.reward.count({
      where: { id: { in: rewardIds }, tenantId, deletedAt: null },
    });
    if (found !== rewardIds.length) {
      throw new ValidationError("One or more rewards do not exist in this tenant");
    }
  }
}
