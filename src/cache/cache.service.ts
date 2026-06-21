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
 *
 * `getOrSet` adds process-local singleflight protection: when N concurrent requests all
 * miss the same key, only the first hits the DB; the rest join the in-flight promise. This
 * prevents "thundering herd" / cache stampede on hot keys after a cold start or invalidation.
 * Note: singleflight is per-process — in multi-instance deployments, at most one request
 * per pod hits the DB on a miss (not one globally), which is still a dramatic reduction.
 */
@Injectable()
export class CacheService implements OnApplicationShutdown {
  private readonly logger = new Logger(CacheService.name);
  private readonly redis: ReturnType<typeof createRedis>;
  // In-flight requests: key → Promise of the DB fetch + cache set.
  private readonly inflight = new Map<string, Promise<unknown>>();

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

  /**
   * Cache-aside read with singleflight stampede protection.
   *
   * Checks the cache first. On a miss, deduplicates concurrent callers: only the first
   * request for a given `key` invokes `fn`; subsequent concurrent callers wait on the same
   * promise. The computed value is written to cache before the promise resolves.
   *
   * Falls back to calling `fn` directly on any cache error so degraded Redis never blocks
   * the request path.
   */
  async getOrSet<T>(key: string, ttlSeconds: number, fn: () => Promise<T>): Promise<T> {
    // Fast path: cache hit.
    const cached = await this.get<T>(key);
    if (cached !== null) return cached;

    // Singleflight: if a concurrent request is already computing this key, wait for it.
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;

    const promise = fn()
      .then(async (value) => {
        await this.set(key, value, ttlSeconds);
        return value;
      })
      .catch(async (err) => {
        // On DB error, propagate the error but still clean up the inflight entry
        // so the next caller retries rather than waiting for a rejected promise.
        throw err;
      })
      .finally(() => {
        this.inflight.delete(key);
      });

    this.inflight.set(key, promise);
    return promise;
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
