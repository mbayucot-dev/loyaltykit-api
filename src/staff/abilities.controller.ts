import { Controller, Get, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "@/common/guards/jwt-auth.guard";
import { TenantGuard } from "@/common/guards/tenant.guard";
import { CurrentUser, type AuthUser } from "@/auth/current-user.decorator";
import { PrismaService } from "@/prisma/prisma.service";
import { CaslAbilityFactory } from "@/casl/ability.factory";

// The current user's effective CASL rules — the frontend rebuilds an Ability from these to
// gate UI (show/hide actions). Any authenticated user can read their own abilities.
@ApiTags("abilities")
@ApiBearerAuth()
@Controller({ path: "abilities", version: "1" })
@UseGuards(JwtAuthGuard, TenantGuard)
export class AbilitiesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly factory: CaslAbilityFactory,
  ) {}

  @Get()
  @ApiOperation({ summary: "Current user's effective CASL ability rules" })
  async mine(@CurrentUser() user: AuthUser) {
    const grants = await this.prisma.permissionGrant.findMany({
      where: { userId: user.id, tenantId: user.tenantId },
    });
    const ability = this.factory.build(user.role, grants);
    return { role: user.role, rules: ability.rules };
  }
}
