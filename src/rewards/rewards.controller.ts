import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "@/common/guards/jwt-auth.guard";
import { TenantGuard } from "@/common/guards/tenant.guard";
import { PoliciesGuard } from "@/casl/policies.guard";
import { CheckPolicies } from "@/casl/check-policies.decorator";
import { RewardsService } from "./rewards.service";
import { CreateRewardDto } from "./dto/create-reward.dto";
import { UpdateRewardDto } from "./dto/update-reward.dto";

@ApiTags("rewards")
@ApiBearerAuth()
@Controller({ path: "rewards", version: "1" })
@UseGuards(JwtAuthGuard, TenantGuard, PoliciesGuard)
export class RewardsController {
  constructor(private readonly rewards: RewardsService) {}

  @Get()
  @CheckPolicies((a) => a.can("read", "Reward"))
  @ApiOperation({ summary: "List rewards (paginated, tenant-scoped)" })
  @ApiQuery({ name: "page", required: false, example: 1 })
  @ApiQuery({ name: "limit", required: false, example: 20 })
  @ApiQuery({ name: "search", required: false })
  @ApiQuery({ name: "sort", required: false })
  @ApiQuery({ name: "dir", required: false, enum: ["asc", "desc"] })
  findAll(
    @Query("page") page = "1",
    @Query("limit") limit = "20",
    @Query("search") search?: string,
    @Query("sort") sort?: string,
    @Query("dir") dir?: string,
  ) {
    return this.rewards.findAll(Number(page), Number(limit), search, sort, dir);
  }

  @Post()
  @CheckPolicies((a) => a.can("create", "Reward"))
  @ApiOperation({ summary: "Create a reward (voucher or points)" })
  create(@Body() dto: CreateRewardDto) {
    return this.rewards.create(dto);
  }

  @Patch(":id")
  @CheckPolicies((a) => a.can("update", "Reward"))
  @ApiOperation({ summary: "Update a reward (optimistic-locked via version)" })
  update(@Param("id") id: string, @Body() dto: UpdateRewardDto) {
    return this.rewards.update(id, dto);
  }

  @Delete(":id")
  @HttpCode(204)
  @CheckPolicies((a) => a.can("delete", "Reward"))
  @ApiOperation({ summary: "Soft-delete a reward" })
  remove(@Param("id") id: string) {
    return this.rewards.remove(id);
  }
}
