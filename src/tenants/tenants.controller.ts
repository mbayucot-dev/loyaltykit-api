import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  UseGuards,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Role } from "@/generated/prisma/client";
import { JwtAuthGuard } from "@/common/guards/jwt-auth.guard";
import { TenantGuard } from "@/common/guards/tenant.guard";
import { RolesGuard } from "@/common/guards/roles.guard";
import { PlatformAdminGuard } from "@/common/guards/platform-admin.guard";
import { Roles } from "@/common/decorators/roles.decorator";
import { CurrentUser, type AuthUser } from "@/auth/current-user.decorator";
import { TenantsService } from "./tenants.service";
import { UpdateTenantDto } from "./dto/update-tenant.dto";

@ApiTags("tenants")
@ApiBearerAuth()
@Controller({ path: "tenants", version: "1" })
@UseGuards(JwtAuthGuard, TenantGuard)
export class TenantsController {
  constructor(private readonly tenants: TenantsService) {}

  @Get("me")
  @ApiOperation({ summary: "Get the current tenant" })
  getMine() {
    return this.tenants.getMine();
  }

  @Patch("me")
  @Roles(Role.ADMIN)
  @UseGuards(RolesGuard)
  @ApiOperation({ summary: "Update the current tenant (name, logo)" })
  updateMine(@Body() dto: UpdateTenantDto) {
    return this.tenants.updateMine(dto);
  }

  @Delete(":id")
  @HttpCode(204)
  @UseGuards(PlatformAdminGuard)
  @ApiOperation({ summary: "Soft-delete a tenant (platform admins only)" })
  remove(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.tenants.softDelete(user, id);
  }

  @Post(":id/restore")
  @HttpCode(200)
  @UseGuards(PlatformAdminGuard)
  @ApiOperation({ summary: "Restore a soft-deleted tenant (platform admins only)" })
  restore(@CurrentUser() user: AuthUser, @Param("id") id: string) {
    return this.tenants.restore(user, id);
  }
}
