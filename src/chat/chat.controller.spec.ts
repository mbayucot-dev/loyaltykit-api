import { ChatController } from "./chat.controller";

const user: any = {
  id: "u1",
  email: "a@x.com",
  tenantId: "t1",
  role: "ADMIN",
  isPlatformAdmin: false,
};

function make() {
  const chat: any = {
    listUsers: jest.fn().mockResolvedValue([]),
    thread: jest.fn().mockResolvedValue({ messages: [], nextCursor: null }),
    unread: jest.fn().mockResolvedValue({ total: 0, byUser: {} }),
    send: jest.fn().mockResolvedValue({ id: "m1" }),
  };
  return { controller: new ChatController(chat), chat };
}

describe("ChatController", () => {
  it("lists users for the current user", () => {
    const { controller, chat } = make();
    controller.listUsers(user);
    expect(chat.listUsers).toHaveBeenCalledWith("u1");
  });

  it("fetches a thread page with another user", () => {
    const { controller, chat } = make();
    controller.thread(user, "u2", "m0", "30");
    expect(chat.thread).toHaveBeenCalledWith("u1", "u2", "m0", 30);
  });

  it("defaults the page size when limit is omitted", () => {
    const { controller, chat } = make();
    controller.thread(user, "u2");
    expect(chat.thread).toHaveBeenCalledWith("u1", "u2", undefined, 30);
  });

  it("returns unread counts for the current user", () => {
    const { controller, chat } = make();
    controller.unread(user);
    expect(chat.unread).toHaveBeenCalledWith("u1");
  });

  it("sends a message as the current user", () => {
    const { controller, chat } = make();
    controller.send(user, { recipientId: "u2", body: "hi" });
    expect(chat.send).toHaveBeenCalledWith("u1", { recipientId: "u2", body: "hi" });
  });
});
