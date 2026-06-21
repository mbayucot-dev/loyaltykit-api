import { Injectable } from "@nestjs/common";
import { Prisma } from "@/generated/prisma/client";
import { PrismaService } from "@/prisma/prisma.service";
import { TenantService } from "@/common/cls/tenant.service";
import { parsePage, parseLimit } from "@/common/list-params";

@Injectable()
export class TransactionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenant: TenantService,
  ) {}

  async findAll(
    page = 1,
    limit = 20,
    opts: {
      campaignId?: string;
      memberId?: string;
      search?: string;
      type?: string;
      dir?: string;
    } = {},
  ) {
    page = parsePage(page);
    limit = parseLimit(limit);
    const { tenantId } = this.tenant.require();
    const { campaignId, memberId, search, type, dir } = opts;
    const where: Prisma.RewardTransactionWhereInput = {
      tenantId,
      ...(campaignId && { campaignId }),
      ...(memberId && { memberId }),
      ...((type === "VOUCHER" || type === "POINTS") && { type }),
      ...(search && {
        OR: [
          { refCode: { contains: search, mode: "insensitive" } },
          { voucherCode: { contains: search, mode: "insensitive" } },
          { member: { email: { contains: search, mode: "insensitive" } } },
          { campaign: { name: { contains: search, mode: "insensitive" } } },
          { reward: { name: { contains: search, mode: "insensitive" } } },
        ],
      }),
    };

    const data = await this.prisma.rewardTransaction.findMany({
      where,
      include: {
        member: { select: { id: true, email: true, firstName: true, lastName: true } },
        reward: { select: { id: true, name: true, type: true } },
        campaign: { select: { id: true, name: true } },
      },
      orderBy: { issuedAt: dir === "asc" ? "asc" : "desc" },
      skip: (page - 1) * limit,
      take: limit,
    });
    const total = await this.prisma.rewardTransaction.count({ where });
    return { data, total, page, limit };
  }
}
