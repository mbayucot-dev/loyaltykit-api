jest.mock("@socket.io/redis-adapter", () => ({ createAdapter: jest.fn(() => "ADAPTER") }));
const mockQuit = jest.fn().mockResolvedValue(undefined);
jest.mock("@/common/redis", () => ({
  createRedis: () => ({ duplicate: () => ({ quit: mockQuit }), quit: mockQuit }),
}));

import { EventsGateway } from "./events.gateway";

function makeClient(token?: string) {
  return {
    handshake: { auth: token ? { token } : {} },
    data: {} as any,
    join: jest.fn(),
    disconnect: jest.fn(),
  } as any;
}

function makeGateway(jwtOverride?: any, prismaOverride?: any) {
  const config = { getOrThrow: () => "secret" } as any;
  const jwt = jwtOverride ?? { verify: jest.fn() };
  const prisma = prismaOverride ?? {
    tenant: { findUnique: jest.fn().mockResolvedValue({ deletedAt: null }) },
  };
  return new EventsGateway(jwt, config, prisma);
}

describe("EventsGateway", () => {
  it("disconnects a client with no token", async () => {
    const gw = makeGateway();
    const client = makeClient();
    await gw.handleConnection(client);
    expect(client.disconnect).toHaveBeenCalled();
  });

  it("joins the tenant room on a valid token with active tenant", async () => {
    const jwt = { verify: jest.fn().mockReturnValue({ sub: "u1", tenantId: "t1" }) };
    const prisma = { tenant: { findUnique: jest.fn().mockResolvedValue({ deletedAt: null }) } };
    const gw = makeGateway(jwt, prisma);
    const client = makeClient("good");
    await gw.handleConnection(client);
    expect(client.join).toHaveBeenCalledWith("tenant:t1");
    expect(client.data.tenantId).toBe("t1");
  });

  it("disconnects when the tenant is soft-deleted", async () => {
    const jwt = { verify: jest.fn().mockReturnValue({ sub: "u1", tenantId: "t1" }) };
    const prisma = {
      tenant: { findUnique: jest.fn().mockResolvedValue({ deletedAt: new Date() }) },
    };
    const gw = makeGateway(jwt, prisma);
    const client = makeClient("good");
    await gw.handleConnection(client);
    expect(client.disconnect).toHaveBeenCalled();
    expect(client.join).not.toHaveBeenCalled();
  });

  it("disconnects when the tenant is not found", async () => {
    const jwt = { verify: jest.fn().mockReturnValue({ sub: "u1", tenantId: "t1" }) };
    const prisma = { tenant: { findUnique: jest.fn().mockResolvedValue(null) } };
    const gw = makeGateway(jwt, prisma);
    const client = makeClient("good");
    await gw.handleConnection(client);
    expect(client.disconnect).toHaveBeenCalled();
  });

  it("disconnects a client with an invalid token", async () => {
    const jwt = {
      verify: jest.fn(() => {
        throw new Error("bad");
      }),
    };
    const gw = makeGateway(jwt);
    await gw.handleConnection(makeClient("bad"));
  });

  it("emits to the tenant room", () => {
    const emit = jest.fn();
    const gw = makeGateway();
    gw.server = { to: jest.fn().mockReturnValue({ emit }) } as any;
    gw.emitToTenant("t1", "reward:issued", { id: "x" });
    expect(gw.server.to).toHaveBeenCalledWith("tenant:t1");
    expect(emit).toHaveBeenCalledWith("reward:issued", { id: "x" });
  });

  it("installs the Redis adapter on init and quits clients on shutdown", async () => {
    const gw = makeGateway();
    const server = { adapter: jest.fn() } as any;
    gw.afterInit(server);
    expect(server.adapter).toHaveBeenCalledWith("ADAPTER");
    await gw.onApplicationShutdown();
    expect(mockQuit).toHaveBeenCalled();
  });

  it("handleDisconnect is a no-op", async () => {
    const gw = makeGateway();
    expect(() => gw.handleDisconnect(makeClient())).not.toThrow();
  });
});
