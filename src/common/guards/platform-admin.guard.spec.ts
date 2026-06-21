import { ForbiddenException } from "@nestjs/common";
import { PlatformAdminGuard } from "./platform-admin.guard";

function makeCtx(user?: any) {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
  } as any;
}

describe("PlatformAdminGuard", () => {
  const guard = new PlatformAdminGuard();

  it("allows platform admins", () => {
    expect(guard.canActivate(makeCtx({ isPlatformAdmin: true }))).toBe(true);
  });

  it("throws ForbiddenException for regular users", () => {
    expect(() => guard.canActivate(makeCtx({ isPlatformAdmin: false }))).toThrow(
      ForbiddenException,
    );
  });

  it("throws ForbiddenException when no user is present", () => {
    expect(() => guard.canActivate(makeCtx(undefined))).toThrow(ForbiddenException);
  });
});
