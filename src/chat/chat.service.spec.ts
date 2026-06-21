import { ChatService } from "./chat.service";
import { NotFoundError, ValidationError } from "@/common/errors/domain.error";

const msg = {
  id: "m1",
  tenantId: "t1",
  senderId: "u1",
  recipientId: "u2",
  body: "hi",
  readAt: null,
};

function make() {
  const prisma: any = {
    user: {
      findMany: jest
        .fn()
        .mockResolvedValue([{ id: "u2", email: "b@x.com", name: "Bob", role: "MANAGER" }]),
      findFirst: jest.fn().mockResolvedValue({ id: "u2", tenantId: "t1" }),
    },
    chatMessage: {
      findMany: jest.fn().mockResolvedValue([msg]),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue(msg),
      count: jest.fn().mockResolvedValue(3),
      groupBy: jest.fn().mockResolvedValue([{ senderId: "u2", _count: { _all: 3 } }]),
    },
  };
  const tenant: any = { require: () => ({ tenantId: "t1" }) };
  const gateway: any = { emitToUser: jest.fn() };
  return { service: new ChatService(prisma, tenant, gateway), prisma, gateway };
}

describe("ChatService", () => {
  it("lists tenant staff users excluding self", async () => {
    const { service, prisma } = make();
    await service.listUsers("u1");
    expect(prisma.user.findMany.mock.calls[0][0].where).toMatchObject({
      tenantId: "t1",
      id: { not: "u1" },
    });
  });

  it("marks the other party's messages read and returns a newest-first page", async () => {
    const { service, prisma } = make();
    const res = await service.thread("u1", "u2");
    expect(prisma.chatMessage.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: "t1", senderId: "u2", recipientId: "u1", readAt: null },
      }),
    );
    expect(prisma.chatMessage.findMany.mock.calls[0][0].orderBy).toEqual({ createdAt: "desc" });
    expect(res.messages).toHaveLength(1);
    expect(res).toHaveProperty("nextCursor");
  });

  it("uses a cursor when paginating earlier messages", async () => {
    const { service, prisma } = make();
    await service.thread("u1", "u2", "m0", 30);
    const args = prisma.chatMessage.findMany.mock.calls[0][0];
    expect(args.cursor).toEqual({ id: "m0" });
    expect(args.skip).toBe(1);
  });

  it("sets nextCursor when a full page is returned", async () => {
    const { service } = make();
    const res = await service.thread("u1", "u2", undefined, 1); // findMany returns 1 → page full
    expect(res.nextCursor).toBe("m1");
  });

  it("reports unread totals and per-sender counts", async () => {
    const { service } = make();
    const res = await service.unread("u1");
    expect(res.total).toBe(3);
    expect(res.byUser.u2).toBe(3);
  });

  it("sends a message and pushes it in real time to both ends", async () => {
    const { service, gateway } = make();
    await service.send("u1", { recipientId: "u2", body: "hi" });
    expect(gateway.emitToUser).toHaveBeenCalledWith("u2", "chat:message", msg);
    expect(gateway.emitToUser).toHaveBeenCalledWith("u1", "chat:message", msg);
  });

  it("rejects messaging yourself", async () => {
    const { service } = make();
    await expect(service.send("u1", { recipientId: "u1", body: "hi" })).rejects.toThrow(
      ValidationError,
    );
  });

  it("rejects an unknown recipient", async () => {
    const { service, prisma } = make();
    prisma.user.findFirst.mockResolvedValueOnce(null);
    await expect(service.send("u1", { recipientId: "ghost", body: "hi" })).rejects.toThrow(
      NotFoundError,
    );
  });
});
