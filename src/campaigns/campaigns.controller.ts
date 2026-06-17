import {
  Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query, UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "@/common/guards/jwt-auth.guard";
import { TenantGuard } from "@/common/guards/tenant.guard";
import { PoliciesGuard } from "@/casl/policies.guard";
import { CheckPolicies } from "@/casl/check-policies.decorator";
import { RequireFlag } from "@/feature-flags/require-flag.decorator";
import { FeatureFlagGuard } from "@/feature-flags/feature-flag.guard";
import { IssuanceService } from "@/issuance/issuance.service";
import { CampaignsService } from "./campaigns.service";
import { CreateCampaignDto } from "./dto/create-campaign.dto";
import { UpdateCampaignDto } from "./dto/update-campaign.dto";
import { UpdateCampaignStatusDto } from "./dto/update-status.dto";
import { PreviewAudienceDto } from "./dto/preview-audience.dto";

@ApiTags("campaigns")
@ApiBearerAuth()
@Controller({ path: "campaigns", version: "1" })
@UseGuards(JwtAuthGuard, TenantGuard, PoliciesGuard)
export class CampaignsController {
  constructor(
    private readonly campaigns: CampaignsService,
    private readonly issuance: IssuanceService,
  ) {}

  @Get()
  @CheckPolicies((a) => a.can("read", "Campaign"))
  @ApiOperation({ summary: "List campaigns (with attached rewards)" })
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
    return this.campaigns.findAll(Number(page), Number(limit), search, sort, dir);
  }

  @Post("preview-audience")
  @HttpCode(200)
  @CheckPolicies((a) => a.can("read", "Campaign"))
  @ApiOperation({ summary: "Preview the audience (count + sample) for filters" })
  preview(@Body() dto: PreviewAudienceDto) {
    return this.campaigns.previewAudience(dto);
  }

  @Get(":id")
  @CheckPolicies((a) => a.can("read", "Campaign"))
  @ApiOperation({ summary: "Get a campaign" })
  findOne(@Param("id") id: string) {
    return this.campaigns.findOne(id);
  }

  @Post()
  @CheckPolicies((a) => a.can("create", "Campaign"))
  @ApiOperation({ summary: "Create a campaign with audience filters + rewards" })
  create(@Body() dto: CreateCampaignDto) {
    return this.campaigns.create(dto);
  }

  @Patch(":id")
  @CheckPolicies((a) => a.can("update", "Campaign"))
  @ApiOperation({ summary: "Update a campaign (optimistic-locked)" })
  update(
    @Param("id") id: string,
    @Body() dto: UpdateCampaignDto,
  ) {
    return this.campaigns.update(id, dto);
  }

  @Patch(":id/status")
  @CheckPolicies((a) => a.can("update", "Campaign"))
  @ApiOperation({ summary: "Transition campaign status (state-machine enforced)" })
  updateStatus(
    @Param("id") id: string,
    @Body() dto: UpdateCampaignStatusDto,
  ) {
    return this.campaigns.updateStatus(id, dto.status, dto.version);
  }

  @Post(":id/run")
  @HttpCode(202)
  @CheckPolicies((a) => a.can("update", "Campaign"))
  @RequireFlag("manualIssuance")
  @UseGuards(FeatureFlagGuard)
  @ApiOperation({ summary: "Run issuance for this campaign now (enqueues a job)" })
  async run(@Param("id") id: string) {
    const campaign = await this.campaigns.findOne(id); // validates tenant ownership
    await this.issuance.enqueueCampaign(campaign.id, campaign.tenantId);
    return { enqueued: true };
  }

  @Delete(":id")
  @HttpCode(204)
  @CheckPolicies((a) => a.can("delete", "Campaign"))
  @ApiOperation({ summary: "Delete a campaign" })
  remove(@Param("id") id: string) {
    return this.campaigns.remove(id);
  }
}
