const store = new Map<string, string>();
const mockRedis = {
  get: jest.fn((k: string) => Promise.resolve(store.get(k) ?? null)),
  set: jest.fn((k: string, v: string) => { store.set(k, v); return Promise.resolve("OK"); }),
  incr: jest.fn((k: string) => { const n = Number(store.get(k) ?? 0) + 1; store.set(k, String(n)); return Promise.resolve(n); }),
  quit: jest.fn().mockResolvedValue(undefined),
};
jest.mock("@/common/redis", () => ({ createRedis: () => mockRedis }));

import { CacheService } from "./cache.service";

describe("CacheService", () => {
  beforeEach(() => store.clear());

  it("round-trips JSON via get/set", async () => {
    const svc = new CacheService({ getOrThrow: () => "redis://localhost:6379" } as any, { inc: jest.fn() } as any);
    await svc.set("k", { a: 1 }, 30);
    expect(await svc.get("k")).toEqual({ a: 1 });
  });

  it("returns null on a miss", async () => {
    const svc = new CacheService({ getOrThrow: () => "redis://localhost:6379" } as any, { inc: jest.fn() } as any);
    expect(await svc.get("missing")).toBeNull();
  });

  it("invalidate bumps the namespace version", async () => {
    const svc = new CacheService({ getOrThrow: () => "redis://localhost:6379" } as any, { inc: jest.fn() } as any);
    expect(await svc.version("rewards:t1")).toBe(0);
    await svc.invalidate("rewards:t1");
    expect(await svc.version("rewards:t1")).toBe(1);
  });

  it("degrades to null if Redis throws (best-effort)", async () => {
    mockRedis.get.mockRejectedValueOnce(new Error("down"));
    const svc = new CacheService({ getOrThrow: () => "redis://localhost:6379" } as any, { inc: jest.fn() } as any);
    expect(await svc.get("k")).toBeNull();
  });

  it("swallows set/version/invalidate errors", async () => {
    mockRedis.set.mockRejectedValueOnce(new Error("down"));
    mockRedis.get.mockRejectedValueOnce(new Error("down"));
    mockRedis.incr.mockRejectedValueOnce(new Error("down"));
    const svc = new CacheService({ getOrThrow: () => "redis://localhost:6379" } as any, { inc: jest.fn() } as any);
    await expect(svc.set("k", {}, 10)).resolves.toBeUndefined();
    expect(await svc.version("ns")).toBe(0);
    await expect(svc.invalidate("ns")).resolves.toBeUndefined();
  });

  it("quits the connection on shutdown", async () => {
    const svc = new CacheService({ getOrThrow: () => "redis://localhost:6379" } as any, { inc: jest.fn() } as any);
    await svc.onApplicationShutdown();
    expect(mockRedis.quit).toHaveBeenCalled();
  });
});
