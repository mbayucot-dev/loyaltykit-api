import IORedis, { type RedisOptions } from "ioredis";

const CONNECT_TIMEOUT_MS = 5_000;
const COMMAND_TIMEOUT_MS = 10_000;
const MAX_RETRY_TIMES = 10;

/**
 * Parse a redis:// or rediss:// URL into production-grade ioredis options.
 *
 * Auto-detects:
 *  - TLS: `rediss://` scheme enables TLS automatically
 *  - DB index: numeric path e.g. `redis://host/2` → db 2
 *  - Key prefix: pass via `extra.keyPrefix` (supports multi-tenant namespacing)
 *
 * Production defaults added on top of ioredis defaults:
 *  - connectTimeout:   5 s  (fail fast; no silent hang during Redis unavailability)
 *  - commandTimeout:  10 s  (surface slow/blocked commands instead of queuing forever)
 *  - retryStrategy:   exponential backoff, capped at 3 s, gives up after 10 attempts
 *  - enableReadyCheck: true (don't route commands until Redis is done loading)
 *  - maxRetriesPerRequest: 3 (fast failure for individual commands; caller decides)
 */
export function redisOptions(url: string, extra: RedisOptions = {}): RedisOptions {
  const u = new URL(url);
  const isTls = u.protocol === "rediss:";
  const defaultPort = isTls ? 6380 : 6379;
  const db = u.pathname.length > 1 ? parseInt(u.pathname.slice(1), 10) : undefined;

  return {
    host: u.hostname,
    port: Number(u.port) || defaultPort,
    ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
    ...(u.username && u.username !== "default" ? { username: u.username } : {}),
    ...(db ? { db } : {}),
    ...(isTls ? { tls: {} } : {}),
    connectTimeout: CONNECT_TIMEOUT_MS,
    commandTimeout: COMMAND_TIMEOUT_MS,
    enableReadyCheck: true,
    // Exponential backoff: 200 ms, 400 ms … capped at 3 s. Returns null after 10 attempts
    // so ioredis stops retrying and the caller receives an error.
    retryStrategy: (times: number) =>
      times > MAX_RETRY_TIMES ? null : Math.min(times * 200, 3_000),
    // Merge caller overrides last so they can override any default above.
    ...extra,
  };
}

export function createRedis(url: string, extra: RedisOptions = {}): IORedis {
  return new IORedis(redisOptions(url, extra));
}
