import { Body, Controller, Get, HttpCode, Post, UseGuards } from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Role } from "@/generated/prisma/client";
import { JwtAuthGuard } from "@/common/guards/jwt-auth.guard";
import { RolesGuard } from "@/common/guards/roles.guard";
import { Roles } from "@/common/decorators/roles.decorator";
import { AuthService } from "./auth.service";
import { CurrentUser, type AuthUser } from "./current-user.decorator";
import { LoginDto } from "./dto/login.dto";
import { RegisterDto } from "./dto/register.dto";
import { RefreshDto } from "./dto/refresh.dto";
import { SwitchTenantDto } from "./dto/switch-tenant.dto";
import { ImpersonateDto } from "./dto/impersonate.dto";

@ApiTags("auth")
@Controller({ path: "auth", version: "1" })
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  // NOTE: pipe is bound to @Body (not @UsePipes) so it never runs on other params.
  // Tight per-route limits blunt credential-stuffing / brute force (global is 100/min).
  @Post("login")
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: "Log in — returns access + refresh token" })
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @Post("register")
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: "Register a new user + tenant" })
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @Post("refresh")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @ApiOperation({ summary: "Rotate refresh token, issue a new access token" })
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @Post("logout")
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @ApiOperation({ summary: "Revoke a refresh token" })
  logout(@Body() dto: RefreshDto) {
    return this.auth.logout(dto.refreshToken);
  }

  @Get("tenants")
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  listTenants(@CurrentUser() user: AuthUser) {
    return this.auth.listTenants(user);
  }

  @Get("users")
  @Roles(Role.ADMIN)
  @UseGuards(JwtAuthGuard, RolesGuard)
  listUsers(@CurrentUser() user: AuthUser) {
    return this.auth.listUsers(user);
  }

  @Post("switch-tenant")
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  switchTenant(
    @CurrentUser() user: AuthUser,
    @Body() dto: SwitchTenantDto,
  ) {
    return this.auth.switchTenant(user, dto.tenantId);
  }

  @Post("impersonate")
  @HttpCode(200)
  @Roles(Role.ADMIN)
  @UseGuards(JwtAuthGuard, RolesGuard)
  impersonate(
    @CurrentUser() user: AuthUser,
    @Body() dto: ImpersonateDto,
  ) {
    return this.auth.impersonate(user, dto.userId, dto.reason);
  }

  @Post("stop-impersonation")
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  stopImpersonation(@CurrentUser() user: AuthUser) {
    return this.auth.stopImpersonation(user);
  }
}
