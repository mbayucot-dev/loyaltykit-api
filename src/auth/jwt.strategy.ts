import { Injectable, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PassportStrategy } from "@nestjs/passport";
import { ExtractJwt, Strategy } from "passport-jwt";
import { PrismaService } from "@/prisma/prisma.service";

// `act` is the RFC 8693 "actor" claim — present only while impersonating.
type Actor = { sub: string; email: string };

type JwtPayload = {
  sub: string;
  email: string;
  tenantId: string;
  role: string;
  isPlatformAdmin?: boolean;
  act?: Actor;
};

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      secretOrKey: config.getOrThrow("JWT_SECRET"),
      issuer: config.get("JWT_ISSUER", "loyaltykit"),
      audience: config.get("JWT_AUDIENCE", "loyaltykit"),
    });
  }

  async validate(payload: JwtPayload) {
    // Check current tenant status on every request so existing JWTs are revoked when a
    // tenant is soft-deleted (the token signature alone is not enough).
    const tenant = await this.prisma.tenant.findUnique({
      where: { id: payload.tenantId },
      select: { deletedAt: true },
    });
    if (!tenant || tenant.deletedAt) {
      throw new UnauthorizedException("Tenant is no longer active");
    }

    return {
      id: payload.sub,
      email: payload.email,
      tenantId: payload.tenantId,
      role: payload.role,
      isPlatformAdmin: payload.isPlatformAdmin ?? false,
      act: payload.act,
    };
  }
}
