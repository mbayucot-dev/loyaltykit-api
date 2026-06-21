import { Injectable, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { HealthCheckError, HealthIndicator, type HealthIndicatorResult } from "@nestjs/terminus";
import { createRedis } from "@/common/redis";

// Liveness/readiness probe for Redis — a single PING on a dedicated connection.
@Injectable()
export class RedisHealthIndicator extends HealthIndicator implements OnApplicationShutdown {
  private readonly redis: ReturnType<typeof createRedis>;

  constructor(config: ConfigService) {
    super();
    this.redis = createRedis(config.getOrThrow("REDIS_URL"));
  }

  async pingCheck(key: string): Promise<HealthIndicatorResult> {
    try {
      const pong = await this.redis.ping();
      if (pong !== "PONG") throw new Error(`unexpected reply: ${pong}`);
      return this.getStatus(key, true);
    } catch (e) {
      throw new HealthCheckError(
        "Redis ping failed",
        this.getStatus(key, false, { message: String(e) }),
      );
    }
  }

  async onApplicationShutdown() {
    await this.redis.quit().catch(() => {});
  }
}
