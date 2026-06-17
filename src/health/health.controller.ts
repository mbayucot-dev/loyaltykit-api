import { Controller, Get, VERSION_NEUTRAL } from "@nestjs/common";
import {
  HealthCheck,
  HealthCheckService,
  PrismaHealthIndicator,
} from "@nestjs/terminus";
import { ApiTags } from "@nestjs/swagger";
import { PrismaService } from "@/prisma/prisma.service";
import { RedisHealthIndicator } from "./redis.health";

// Unversioned (/api/health) so orchestrators and load balancers have a stable probe.
@ApiTags("health")
@Controller({ path: "health", version: VERSION_NEUTRAL })
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    private readonly db: PrismaHealthIndicator,
    private readonly redis: RedisHealthIndicator,
    private readonly prisma: PrismaService,
  ) {}

  // Liveness — process is up. No dependency checks, so a flaky DB/Redis can't restart-loop the pod.
  @Get("live")
  @HealthCheck()
  live() {
    return this.health.check([]);
  }

  // Readiness — safe to receive traffic only when DB and Redis are reachable.
  @Get("ready")
  @HealthCheck()
  ready() {
    return this.health.check([
      () => this.db.pingCheck("database", this.prisma),
      () => this.redis.pingCheck("redis"),
    ]);
  }

  // Back-compat alias for existing probes pointed at /api/health.
  @Get()
  @HealthCheck()
  check() {
    return this.ready();
  }
}
