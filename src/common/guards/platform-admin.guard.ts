import { CanActivate, ExecutionContext, Injectable, ForbiddenException } from "@nestjs/common";

// Explicit controller-level guard for platform-admin-only routes.
// TenantsService also checks isPlatformAdmin, but having the guard at the controller boundary
// makes the authority requirement visible and independently testable without calling the service.
@Injectable()
export class PlatformAdminGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    if (!req.user?.isPlatformAdmin) {
      throw new ForbiddenException("Platform admin access required");
    }
    return true;
  }
}
