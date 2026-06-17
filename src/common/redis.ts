import IORedis, { type RedisOptions } from "ioredis";

// Parse a redis:// URL into ioredis connection options. The URL comes from validated
// config (ConfigService), so callers pass it explicitly rather than reading process.env.
export function redisOptions(url: string): RedisOptions {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: Number(u.port) || 6379,
    ...(u.password ? { password: u.password } : {}),
    ...(u.username ? { username: u.username } : {}),
  };
}

export function createRedis(url: string, extra: RedisOptions = {}): IORedis {
  return new IORedis({ ...redisOptions(url), ...extra });
}
