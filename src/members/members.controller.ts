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
  UseInterceptors,
} from "@nestjs/common";
import { ApiBearerAuth, ApiHeader, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "@/common/guards/jwt-auth.guard";
import { TenantGuard } from "@/common/guards/tenant.guard";
import { PoliciesGuard } from "@/casl/policies.guard";
import { CheckPolicies } from "@/casl/check-policies.decorator";
import { IdempotencyInterceptor } from "@/common/interceptors/idempotency.interceptor";
import { MembersService } from "./members.service";
import { CreateMemberDto } from "./dto/create-member.dto";
import { UpdateMemberDto } from "./dto/update-member.dto";

@ApiTags("members")
@ApiBearerAuth()
@Controller({ path: "members", version: "1" })
@UseGuards(JwtAuthGuard, TenantGuard, PoliciesGuard)
export class MembersController {
  constructor(private readonly members: MembersService) {}

  @Get()
  @CheckPolicies((a) => a.can("read", "Member"))
  @ApiOperation({ summary: "List members (paginated, tenant-scoped)" })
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
    return this.members.findAll(Number(page), Number(limit), search, sort, dir);
  }

  @Post()
  @CheckPolicies((a) => a.can("create", "Member"))
  @UseInterceptors(IdempotencyInterceptor)
  @ApiHeader({
    name: "Idempotency-Key",
    required: false,
    description: "De-duplicates retried creates",
  })
  @ApiOperation({ summary: "Create a member" })
  create(@Body() dto: CreateMemberDto) {
    return this.members.create(dto);
  }

  @Patch(":id")
  @CheckPolicies((a) => a.can("update", "Member"))
  @ApiOperation({ summary: "Update a member" })
  update(@Param("id") id: string, @Body() dto: UpdateMemberDto) {
    return this.members.update(id, dto);
  }

  @Delete(":id")
  @HttpCode(204)
  @CheckPolicies((a) => a.can("delete", "Member"))
  @ApiOperation({ summary: "Delete a member" })
  remove(@Param("id") id: string) {
    return this.members.remove(id);
  }
}
