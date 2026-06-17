import { NotFoundException } from "@nestjs/common";
import { FeatureFlagGuard } from "./feature-flag.guard";

const ctx: any = { getHandler: () => ({}), getClass: () => ({}) };

function make(requiredFlag: string | undefined, enabled: boolean) {
  const reflector: any = { getAllAndOverride: () => requiredFlag };
  const flags: any = { isEnabled: () => enabled };
  return new FeatureFlagGuard(reflector, flags);
}

describe("FeatureFlagGuard", () => {
  it("allows routes with no flag", () => {
    expect(make(undefined, false).canActivate(ctx)).toBe(true);
  });

  it("allows when the flag is enabled", () => {
    expect(make("manualIssuance", true).canActivate(ctx)).toBe(true);
  });

  it("404s when the flag is disabled", () => {
    expect(() => make("manualIssuance", false).canActivate(ctx)).toThrow(NotFoundException);
  });
});
