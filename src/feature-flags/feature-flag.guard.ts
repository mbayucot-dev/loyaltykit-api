import { CanActivate, ExecutionContext, Injectable, NotFoundException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { FeatureFlagsService } from "./feature-flags.service";
import { FLAG_KEY } from "./require-flag.decorator";
import type { FeatureFlag } from "./feature-flags";

// Blocks a route when its @RequireFlag(...) is off (404 — the feature simply isn't there).
@Injectable()
export class FeatureFlagGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly flags: FeatureFlagsService,
  ) {}

  canActivate(ctx: ExecutionContext): boolean {
    const flag = this.reflector.getAllAndOverride<FeatureFlag>(FLAG_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!flag) return true;
    if (!this.flags.isEnabled(flag)) throw new NotFoundException("Feature not available");
    return true;
  }
}
