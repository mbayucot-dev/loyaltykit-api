import { Injectable, Logger, OnApplicationShutdown } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectMetric } from "@willsoto/nestjs-prometheus";
import type { Counter } from "prom-client";
import { createRedis } from "@/common/redis";

/**
 * Thin Redis cache. Invalidation uses a per-namespace version counter folded into the
 * cache key: bumping the version makes all prior keys unreachable (they lazily expire via
 * TTL), so we never SCAN/DEL. All operations are best-effort — a cache outage degrades to
 * hitting the database, never an error.
 */
@Injectable()
export class CacheService implements OnApplicationShutdown {
  private readonly logger = new Logger(CacheService.name);
  private readonly redis: ReturnType<typeof createRedis>;

  constructor(
    config: ConfigService,
    @InjectMetric("cache_requests_total") private readonly cacheRequests: Counter<string>,
  ) {
    this.redis = createRedis(config.getOrThrow("REDIS_URL"));
  }

  async get<T>(key: string): Promise<T | null> {
    try {
      const v = await this.redis.get(key);
      this.cacheRequests.inc({ result: v ? "hit" : "miss" });
      return v ? (JSON.parse(v) as T) : null;
    } catch (e) {
      this.logger.warn(`cache get failed: ${e}`);
      return null;
    }
  }

  async set(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    try {
      await this.redis.set(key, JSON.stringify(value), "EX", ttlSeconds);
    } catch (e) {
      this.logger.warn(`cache set failed: ${e}`);
    }
  }

  // Current version for a namespace (0 if unset).
  async version(ns: string): Promise<number> {
    try {
      return Number(await this.redis.get(`ver:${ns}`)) || 0;
    } catch {
      return 0;
    }
  }

  // Invalidate a namespace by bumping its version.
  async invalidate(ns: string): Promise<void> {
    try {
      await this.redis.incr(`ver:${ns}`);
    } catch (e) {
      this.logger.warn(`cache invalidate failed: ${e}`);
    }
  }

  async onApplicationShutdown() {
    await this.redis.quit().catch(() => {});
  }
}
