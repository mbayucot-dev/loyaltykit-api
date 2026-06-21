import { HealthController } from "./health.controller";

describe("HealthController", () => {
  const make = () => {
    const health = { check: jest.fn().mockResolvedValue({ status: "ok" }) } as any;
    const db = { pingCheck: jest.fn().mockResolvedValue({ database: { status: "up" } }) } as any;
    const redis = { pingCheck: jest.fn().mockResolvedValue({ redis: { status: "up" } }) } as any;
    const prisma = {} as any;
    return {
      controller: new HealthController(health, db, redis, prisma),
      health,
      db,
      redis,
      prisma,
    };
  };

  it("live checks nothing (process-only)", async () => {
    const { controller, health } = make();
    expect(await controller.live()).toEqual({ status: "ok" });
    expect(health.check).toHaveBeenCalledWith([]);
  });

  it("ready pings database and redis", async () => {
    const { controller, health, db, redis, prisma } = make();
    expect(await controller.ready()).toEqual({ status: "ok" });
    const indicators = health.check.mock.calls[0][0];
    await indicators[0]();
    await indicators[1]();
    expect(db.pingCheck).toHaveBeenCalledWith("database", prisma);
    expect(redis.pingCheck).toHaveBeenCalledWith("redis");
  });

  it("check aliases ready (back-compat)", async () => {
    const { controller, db, redis } = make();
    expect(await controller.check()).toEqual({ status: "ok" });
    expect(db.pingCheck).not.toHaveBeenCalled(); // indicators are lazy until invoked
    expect(redis.pingCheck).not.toHaveBeenCalled();
  });
});
