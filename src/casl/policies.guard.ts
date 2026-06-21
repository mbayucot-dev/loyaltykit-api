import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PrismaService } from "@/prisma/prisma.service";
import { CacheService } from "@/cache/cache.service";
import { grantsCacheNs, type Grant } from "./ability.factory";
import { CaslAbilityFactory } from "./ability.factory";
import { CHECK_POLICIES_KEY, type PolicyHandler } from "./check-policies.decorator";

/** Loads the current user's role + per-user grants, builds their CASL ability, and enforces
 *  every @CheckPolicies handler on the route. Runs after JwtAuthGuard + TenantGuard.
 *  Grants are cached (short TTL + invalidated on change) so the hot endpoints don't pay a
 *  DB round-trip per request. */
@Injectable()
export class PoliciesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly abilityFactory: CaslAbilityFactory,
    private readonly prisma: PrismaService,
    private readonly cache: CacheService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const handlers =
      this.reflector.getAllAndOverride<PolicyHandler[]>(CHECK_POLICIES_KEY, [
        ctx.getHandler(),
        ctx.getClass(),
      ]) ?? [];
    if (handlers.length === 0) return true;

    const user = ctx.switchToHttp().getRequest().user;
    if (!user) throw new ForbiddenException();

    const ns = grantsCacheNs(user.id);
    const ver = await this.cache.version(ns);
    const key = `${ns}:${ver}`;
    let grants = await this.cache.get<Grant[]>(key);
    if (!grants) {
      // Tenant-scope the read so grant state is bound to the active tenant, not just the
      // globally-unique userId (defence-in-depth alongside the @@unique constraint).
      grants = await this.prisma.permissionGrant.findMany({
        where: { userId: user.id, tenantId: user.tenantId },
      });
      await this.cache.set(key, grants, 60);
    }
    const ability = this.abilityFactory.build(user.role, grants);

    if (!handlers.every((h) => h(ability))) {
      throw new ForbiddenException("Insufficient permissions");
    }
    return true;
  }
}
