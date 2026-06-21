import { ForbiddenException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { Role } from "@/generated/prisma/client";
import { RolesGuard } from "./roles.guard";

function ctxWith(user: unknown) {
  return {
    switchToHttp: () => ({ getRequest: () => ({ user }) }),
    getHandler: () => ({}),
    getClass: () => ({}),
  } as any;
}

describe("RolesGuard", () => {
  it("allows when no roles are required", () => {
    const reflector = { getAllAndOverride: () => undefined } as unknown as Reflector;
    expect(new RolesGuard(reflector).canActivate(ctxWith({ role: "MEMBER" }))).toBe(true);
  });

  it("allows when the user's role is in the required set", () => {
    const reflector = { getAllAndOverride: () => [Role.ADMIN] } as unknown as Reflector;
    expect(new RolesGuard(reflector).canActivate(ctxWith({ role: "ADMIN" }))).toBe(true);
  });

  it("throws when the role is insufficient", () => {
    const reflector = { getAllAndOverride: () => [Role.ADMIN] } as unknown as Reflector;
    expect(() => new RolesGuard(reflector).canActivate(ctxWith({ role: "MEMBER" }))).toThrow(
      ForbiddenException,
    );
  });
});
