import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { TenantService } from "@/common/cls/tenant.service";

// Runs after JwtAuthGuard — extracts tenant/user context from JWT and stores in CLS
@Injectable()
export class TenantGuard implements CanActivate {
  constructor(private readonly tenant: TenantService) {}

  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const user = req.user; // set by JwtAuthGuard
    if (!user) return false;

    this.tenant.set({
      tenantId: user.tenantId,
      userId: user.id,
      role: user.role,
    });

    return true;
  }
}
