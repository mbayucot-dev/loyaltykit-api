import { Body, Controller, Get, Param, Patch, Put, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "@/common/guards/jwt-auth.guard";
import { TenantGuard } from "@/common/guards/tenant.guard";
import { PoliciesGuard } from "@/casl/policies.guard";
import { CheckPolicies } from "@/casl/check-policies.decorator";
import { StaffService } from "./staff.service";
import { UpdateRoleDto } from "./dto/update-role.dto";
import { SetGrantsDto } from "./dto/set-grants.dto";

// Tenant-admin staff management. Every route requires the CASL ability to manage Users,
// which only ADMINs have (unless granted explicitly).
@ApiTags("staff")
@ApiBearerAuth()
@Controller({ path: "staff", version: "1" })
@UseGuards(JwtAuthGuard, TenantGuard, PoliciesGuard)
@CheckPolicies((ability) => ability.can("manage", "User"))
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  @ApiOperation({ summary: "List tenant staff with roles + permission overrides" })
  list() {
    return this.staff.listStaff();
  }

  @Get("catalog")
  @ApiOperation({ summary: "Available actions, subjects, and roles for the permission matrix" })
  catalog() {
    return this.staff.catalog();
  }

  @Patch(":id/role")
  @ApiOperation({ summary: "Change a staff member's role" })
  updateRole(@Param("id") id: string, @Body() dto: UpdateRoleDto) {
    return this.staff.updateRole(id, dto);
  }

  @Put(":id/grants")
  @ApiOperation({ summary: "Replace a staff member's per-user permission overrides" })
  setGrants(@Param("id") id: string, @Body() dto: SetGrantsDto) {
    return this.staff.setGrants(id, dto);
  }
}
