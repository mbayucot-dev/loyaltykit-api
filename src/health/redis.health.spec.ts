const mockRedis = {
  ping: jest.fn().mockResolvedValue("PONG"),
  quit: jest.fn().mockResolvedValue(undefined),
};
jest.mock("@/common/redis", () => ({ createRedis: () => mockRedis }));

import { HealthCheckError } from "@nestjs/terminus";
import { RedisHealthIndicator } from "./redis.health";

describe("RedisHealthIndicator", () => {
  const config = { getOrThrow: () => "redis://localhost:6379" } as any;

  it("reports up when PING replies PONG", async () => {
    const ind = new RedisHealthIndicator(config);
    expect(await ind.pingCheck("redis")).toEqual({ redis: { status: "up" } });
  });

  it("throws when PING returns an unexpected reply", async () => {
    mockRedis.ping.mockResolvedValueOnce("nope");
    const ind = new RedisHealthIndicator(config);
    await expect(ind.pingCheck("redis")).rejects.toBeInstanceOf(HealthCheckError);
  });

  it("throws when PING rejects", async () => {
    mockRedis.ping.mockRejectedValueOnce(new Error("down"));
    const ind = new RedisHealthIndicator(config);
    await expect(ind.pingCheck("redis")).rejects.toBeInstanceOf(HealthCheckError);
  });

  it("quits the connection on shutdown", async () => {
    const ind = new RedisHealthIndicator(config);
    await ind.onApplicationShutdown();
    expect(mockRedis.quit).toHaveBeenCalled();
  });
});
