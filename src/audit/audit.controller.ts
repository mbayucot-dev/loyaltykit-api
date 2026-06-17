import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from "@nestjs/swagger";
import { Role } from "@/generated/prisma/client";
import { JwtAuthGuard } from "@/common/guards/jwt-auth.guard";
import { TenantGuard } from "@/common/guards/tenant.guard";
import { RolesGuard } from "@/common/guards/roles.guard";
import { Roles } from "@/common/decorators/roles.decorator";
import { AuditService } from "./audit.service";

@ApiTags("audit")
@ApiBearerAuth()
@Controller({ path: "audit", version: "1" })
@UseGuards(JwtAuthGuard, TenantGuard)
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @Roles(Role.ADMIN, Role.MANAGER)
  @UseGuards(RolesGuard)
  @ApiOperation({ summary: "Change history for a record (who changed what, when)" })
  @ApiQuery({ name: "entity", example: "Member" })
  @ApiQuery({ name: "entityId" })
  list(@Query("entity") entity: string, @Query("entityId") entityId: string) {
    return this.audit.list(entity, entityId);
  }
}
