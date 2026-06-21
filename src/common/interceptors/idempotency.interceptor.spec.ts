import { ConflictException, Logger } from "@nestjs/common";
import { lastValueFrom, of, throwError } from "rxjs";
import { IdempotencyInterceptor } from "./idempotency.interceptor";

function ctx(headers: Record<string, string>, method = "POST", statusCode = 201) {
  const res: any = {
    statusCode,
    status: jest.fn((c: number) => {
      res.statusCode = c;
      return res;
    }),
  };
  return {
    switchToHttp: () => ({
      getRequest: () => ({ headers, method }),
      getResponse: () => res,
    }),
    res,
  } as any;
}
const handler = (body: unknown) => ({ handle: () => of(body) });

function tenant(tenantId = "tenant-A") {
  return { require: () => ({ tenantId, userId: "u", role: "ADMIN" }) } as any;
}

function makePrisma(existing: any = null) {
  return {
    idempotencyKey: {
      findUnique: jest.fn().mockResolvedValue(existing),
      create: jest.fn().mockResolvedValue({}),
      update: jest.fn().mockResolvedValue({}),
      delete: jest.fn().mockResolvedValue({}),
    },
  } as any;
}

// A stateful in-memory prisma double keyed by the composite (tenantId, key) — lets us prove
// that two tenants sharing a key value don't see each other's rows.
function makeStore() {
  const rows = new Map<string, any>();
  const keyOf = (w: any) => `${w.tenantId_key.tenantId}::${w.tenantId_key.key}`;
  return {
    rows,
    idempotencyKey: {
      findUnique: jest.fn(async ({ where }: any) => rows.get(keyOf(where)) ?? null),
      create: jest.fn(async ({ data }: any) => {
        const k = `${data.tenantId}::${data.key}`;
        if (rows.has(k)) throw new Error("unique violation");
        rows.set(k, { ...data });
        return data;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const next = { ...rows.get(keyOf(where)), ...data };
        rows.set(keyOf(where), next);
        return next;
      }),
      delete: jest.fn(async ({ where }: any) => {
        rows.delete(keyOf(where));
        return {};
      }),
    },
  } as any;
}

describe("IdempotencyInterceptor", () => {
  it("passes through with no key or non-POST", async () => {
    const it1 = new IdempotencyInterceptor(makePrisma(), tenant());
    expect(await lastValueFrom(await it1.intercept(ctx({}), handler("x")))).toBe("x");
    expect(
      await lastValueFrom(
        await it1.intercept(ctx({ "idempotency-key": "k" }, "GET"), handler("y")),
      ),
    ).toBe("y");
  });

  it("replays a cached successful response with its status", async () => {
    const c = ctx({ "idempotency-key": "k" });
    const prisma = makePrisma({
      statusCode: 201,
      response: { id: "x" },
      expiresAt: new Date(Date.now() + 1000),
    });
    const res = await lastValueFrom(
      await new IdempotencyInterceptor(prisma, tenant()).intercept(c, handler("ignored")),
    );
    expect(res).toEqual({ id: "x" });
    expect(c.res.status).toHaveBeenCalledWith(201);
  });

  it("scopes every query to the current tenant", async () => {
    const prisma = makePrisma(null);
    await lastValueFrom(
      await new IdempotencyInterceptor(prisma, tenant("tenant-X")).intercept(
        ctx({ "idempotency-key": "k" }),
        handler({ id: "new" }),
      ),
    );
    expect(prisma.idempotencyKey.findUnique).toHaveBeenCalledWith({
      where: { tenantId_key: { tenantId: "tenant-X", key: "k" } },
    });
    expect(prisma.idempotencyKey.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ tenantId: "tenant-X", key: "k" }),
      }),
    );
  });

  it("does not replay one tenant's cached response to another tenant using the same key", async () => {
    const prisma = makeStore();
    const headers = { "idempotency-key": "order-1" };

    // Tenant A completes a create; its response is cached under (tenant-A, order-1).
    const aRes = await lastValueFrom(
      await new IdempotencyInterceptor(prisma, tenant("tenant-A")).intercept(
        ctx(headers, "POST", 201),
        handler({ id: "A" }),
      ),
    );
    expect(aRes).toEqual({ id: "A" });

    // Tenant B reuses the SAME key — must run its own handler, never replay A's row.
    const bCtx = ctx(headers, "POST", 201);
    const bRes = await lastValueFrom(
      await new IdempotencyInterceptor(prisma, tenant("tenant-B")).intercept(
        bCtx,
        handler({ id: "B" }),
      ),
    );
    expect(bRes).toEqual({ id: "B" });
    expect(bCtx.res.status).not.toHaveBeenCalled(); // a replay would have re-applied A's status from cache

    // Both tenants have independent rows for the same key value.
    expect(prisma.rows.get("tenant-A::order-1")).toBeDefined();
    expect(prisma.rows.get("tenant-B::order-1")).toBeDefined();
  });

  it("409s when the key is still in-flight", async () => {
    const prisma = makePrisma({
      statusCode: 0,
      response: {},
      expiresAt: new Date(Date.now() + 1000),
    });
    await expect(
      new IdempotencyInterceptor(prisma, tenant()).intercept(
        ctx({ "idempotency-key": "k" }),
        handler("x"),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("caches a 2xx response on completion (awaited before emitting)", async () => {
    const prisma = makePrisma(null);
    let updated = false;
    prisma.idempotencyKey.update.mockImplementation(async () => {
      updated = true;
      return {};
    });
    const obs = await new IdempotencyInterceptor(prisma, tenant()).intercept(
      ctx({ "idempotency-key": "k" }, "POST", 201),
      handler({ id: "new" }),
    );
    const body = await lastValueFrom(obs);
    expect(body).toEqual({ id: "new" });
    expect(prisma.idempotencyKey.create).toHaveBeenCalled();
    // The replay record is persisted before the response is emitted, not fire-and-forget.
    expect(updated).toBe(true);
  });

  it("surfaces a replay-persist failure: logs it, releases the key, still returns the body", async () => {
    const prisma = makePrisma(null);
    prisma.idempotencyKey.update.mockRejectedValue(new Error("db down"));
    const errSpy = jest.spyOn(Logger.prototype, "error").mockImplementation(() => undefined);
    const obs = await new IdempotencyInterceptor(prisma, tenant()).intercept(
      ctx({ "idempotency-key": "k" }, "POST", 201),
      handler({ id: "new" }),
    );
    const body = await lastValueFrom(obs);
    expect(body).toEqual({ id: "new" });
    expect(errSpy).toHaveBeenCalled(); // failure surfaced, not swallowed
    expect(prisma.idempotencyKey.delete).toHaveBeenCalledWith({
      where: { tenantId_key: { tenantId: "tenant-A", key: "k" } },
    });
    errSpy.mockRestore();
  });

  it("releases the key on a non-2xx response", async () => {
    const prisma = makePrisma(null);
    const obs = await new IdempotencyInterceptor(prisma, tenant()).intercept(
      ctx({ "idempotency-key": "k" }, "POST", 400),
      handler({ error: "bad" }),
    );
    await lastValueFrom(obs);
    expect(prisma.idempotencyKey.delete).toHaveBeenCalled();
    expect(prisma.idempotencyKey.update).not.toHaveBeenCalled();
  });

  it("releases the key and rethrows when the handler fails", async () => {
    const prisma = makePrisma(null);
    const failing = { handle: () => throwError(() => new Error("handler boom")) } as any;
    const obs = await new IdempotencyInterceptor(prisma, tenant()).intercept(
      ctx({ "idempotency-key": "k" }, "POST", 201),
      failing,
    );
    await expect(lastValueFrom(obs)).rejects.toThrow("handler boom");
    expect(prisma.idempotencyKey.delete).toHaveBeenCalledWith({
      where: { tenantId_key: { tenantId: "tenant-A", key: "k" } },
    });
  });

  it("releases the key when reserving races (concurrent insert)", async () => {
    const prisma = makePrisma(null);
    prisma.idempotencyKey.create.mockRejectedValue(new Error("unique"));
    await expect(
      new IdempotencyInterceptor(prisma, tenant()).intercept(
        ctx({ "idempotency-key": "k" }),
        handler("x"),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
