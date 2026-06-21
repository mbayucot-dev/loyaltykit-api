import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "@/common/guards/jwt-auth.guard";
import { TenantGuard } from "@/common/guards/tenant.guard";
import { PoliciesGuard } from "@/casl/policies.guard";
import { CheckPolicies } from "@/casl/check-policies.decorator";
import { TransactionsService } from "./transactions.service";

@ApiTags("transactions")
@ApiBearerAuth()
@Controller({ path: "transactions", version: "1" })
@UseGuards(JwtAuthGuard, TenantGuard, PoliciesGuard)
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  @Get()
  @CheckPolicies((a) => a.can("read", "RewardTransaction"))
  @ApiOperation({ summary: "List issued rewards (filter by campaign or member)" })
  @ApiQuery({ name: "page", required: false, example: 1 })
  @ApiQuery({ name: "limit", required: false, example: 20 })
  @ApiQuery({ name: "campaignId", required: false })
  @ApiQuery({ name: "memberId", required: false })
  @ApiQuery({ name: "search", required: false })
  @ApiQuery({ name: "type", required: false, enum: ["VOUCHER", "POINTS"] })
  @ApiQuery({ name: "dir", required: false, enum: ["asc", "desc"] })
  findAll(
    @Query("page") page = "1",
    @Query("limit") limit = "20",
    @Query("campaignId") campaignId?: string,
    @Query("memberId") memberId?: string,
    @Query("search") search?: string,
    @Query("type") type?: string,
    @Query("dir") dir?: string,
  ) {
    return this.transactions.findAll(Number(page), Number(limit), {
      campaignId,
      memberId,
      search,
      type,
      dir,
    });
  }
}
