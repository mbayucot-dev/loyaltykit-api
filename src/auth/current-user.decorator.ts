import { createParamDecorator, ExecutionContext } from "@nestjs/common";

export type AuthUser = {
  id: string;
  email: string;
  tenantId: string;
  role: string;
  isPlatformAdmin: boolean;
  act?: { sub: string; email: string };
};

// Reads the user that JwtAuthGuard (passport-jwt) attached to the request.
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser => {
    return ctx.switchToHttp().getRequest().user;
  },
);
