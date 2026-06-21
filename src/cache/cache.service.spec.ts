const store = new Map<string, string>();
const mockRedis = {
  get: jest.fn((k: string) => Promise.resolve(store.get(k) ?? null)),
  set: jest.fn((k: string, v: string) => {
    store.set(k, v);
    return Promise.resolve("OK");
  }),
  incr: jest.fn((k: string) => {
    const n = Number(store.get(k) ?? 0) + 1;
    store.set(k, String(n));
    return Promise.resolve(n);
  }),
  quit: jest.fn().mockResolvedValue(undefined),
};
jest.mock("@/common/redis", () => ({ createRedis: () => mockRedis }));

import { CacheService } from "./cache.service";

describe("CacheService", () => {
  beforeEach(() => store.clear());

  it("round-trips JSON via get/set", async () => {
    const svc = new CacheService(
      { getOrThrow: () => "redis://localhost:6379" } as any,
      { inc: jest.fn() } as any,
    );
    await svc.set("k", { a: 1 }, 30);
    expect(await svc.get("k")).toEqual({ a: 1 });
  });

  it("returns null on a miss", async () => {
    const svc = new CacheService(
      { getOrThrow: () => "redis://localhost:6379" } as any,
      { inc: jest.fn() } as any,
    );
    expect(await svc.get("missing")).toBeNull();
  });

  it("invalidate bumps the namespace version", async () => {
    const svc = new CacheService(
      { getOrThrow: () => "redis://localhost:6379" } as any,
      { inc: jest.fn() } as any,
    );
    expect(await svc.version("rewards:t1")).toBe(0);
    await svc.invalidate("rewards:t1");
    expect(await svc.version("rewards:t1")).toBe(1);
  });

  it("degrades to null if Redis throws (best-effort)", async () => {
    mockRedis.get.mockRejectedValueOnce(new Error("down"));
    const svc = new CacheService(
      { getOrThrow: () => "redis://localhost:6379" } as any,
      { inc: jest.fn() } as any,
    );
    expect(await svc.get("k")).toBeNull();
  });

  it("swallows set/version/invalidate errors", async () => {
    mockRedis.set.mockRejectedValueOnce(new Error("down"));
    mockRedis.get.mockRejectedValueOnce(new Error("down"));
    mockRedis.incr.mockRejectedValueOnce(new Error("down"));
    const svc = new CacheService(
      { getOrThrow: () => "redis://localhost:6379" } as any,
      { inc: jest.fn() } as any,
    );
    await expect(svc.set("k", {}, 10)).resolves.toBeUndefined();
    expect(await svc.version("ns")).toBe(0);
    await expect(svc.invalidate("ns")).resolves.toBeUndefined();
  });

  it("quits the connection on shutdown", async () => {
    const svc = new CacheService(
      { getOrThrow: () => "redis://localhost:6379" } as any,
      { inc: jest.fn() } as any,
    );
    await svc.onApplicationShutdown();
    expect(mockRedis.quit).toHaveBeenCalled();
  });

  describe("getOrSet — singleflight stampede protection", () => {
    it("returns cached value without calling fn on a cache hit", async () => {
      const svc = new CacheService(
        { getOrThrow: () => "redis://localhost:6379" } as any,
        { inc: jest.fn() } as any,
      );
      await svc.set("hit-key", { x: 1 }, 60);
      const fn = jest.fn().mockResolvedValue({ x: 99 });
      const result = await svc.getOrSet("hit-key", 60, fn);
      expect(result).toEqual({ x: 1 });
      expect(fn).not.toHaveBeenCalled();
    });

    it("calls fn once and caches the result on a miss", async () => {
      const svc = new CacheService(
        { getOrThrow: () => "redis://localhost:6379" } as any,
        { inc: jest.fn() } as any,
      );
      const fn = jest.fn().mockResolvedValue({ computed: true });
      const result = await svc.getOrSet("miss-key", 60, fn);
      expect(result).toEqual({ computed: true });
      expect(fn).toHaveBeenCalledTimes(1);
      // Value is now in cache — subsequent get returns it.
      expect(await svc.get("miss-key")).toEqual({ computed: true });
    });

    it("deduplicates concurrent callers — fn is called only once per key", async () => {
      const svc = new CacheService(
        { getOrThrow: () => "redis://localhost:6379" } as any,
        { inc: jest.fn() } as any,
      );
      let resolveCompute!: (v: string) => void;
      const computePromise = new Promise<string>((res) => {
        resolveCompute = res;
      });
      const fn = jest.fn().mockReturnValue(computePromise);

      // Fire 5 concurrent getOrSet calls before fn resolves.
      const calls = Array.from({ length: 5 }, () => svc.getOrSet("flight-key", 60, fn));

      // Resolve the single in-flight computation.
      resolveCompute("result-value");
      const results = await Promise.all(calls);

      // fn was called exactly once despite 5 concurrent misses.
      expect(fn).toHaveBeenCalledTimes(1);
      // All callers received the same value.
      expect(results).toEqual(Array(5).fill("result-value"));
    });

    it("propagates fn errors and clears the inflight entry so the next call retries", async () => {
      const svc = new CacheService(
        { getOrThrow: () => "redis://localhost:6379" } as any,
        { inc: jest.fn() } as any,
      );
      const fn = jest.fn().mockRejectedValue(new Error("db down"));
      await expect(svc.getOrSet("err-key", 60, fn)).rejects.toThrow("db down");
      // Inflight entry was cleared — a subsequent call retries fn.
      fn.mockResolvedValue({ recovered: true });
      const result = await svc.getOrSet("err-key", 60, fn);
      expect(result).toEqual({ recovered: true });
      expect(fn).toHaveBeenCalledTimes(2);
    });
  });
});
