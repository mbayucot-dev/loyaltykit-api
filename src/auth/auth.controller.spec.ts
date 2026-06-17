import { AuthController } from "./auth.controller";

describe("AuthController", () => {
  const auth = {
    login: jest.fn().mockResolvedValue("login"),
    register: jest.fn().mockResolvedValue("register"),
    refresh: jest.fn().mockResolvedValue("refresh"),
    logout: jest.fn().mockResolvedValue("logout"),
    listTenants: jest.fn(),
    listUsers: jest.fn(),
    switchTenant: jest.fn(),
    impersonate: jest.fn(),
    stopImpersonation: jest.fn(),
  } as any;
  const c = new AuthController(auth);
  const user = { id: "u1" } as any;

  it("delegates each route to the service", async () => {
    await c.login({ email: "a", password: "b" } as any);
    await c.register({} as any);
    await c.refresh({ refreshToken: "r" } as any);
    await c.logout({ refreshToken: "r" } as any);
    c.listTenants(user);
    c.listUsers(user);
    c.switchTenant(user, { tenantId: "t2" } as any);
    c.impersonate(user, { userId: "u2", reason: "support" } as any);
    c.stopImpersonation(user);

    expect(auth.login).toHaveBeenCalled();
    expect(auth.refresh).toHaveBeenCalledWith("r");
    expect(auth.logout).toHaveBeenCalledWith("r");
    expect(auth.switchTenant).toHaveBeenCalledWith(user, "t2");
    expect(auth.impersonate).toHaveBeenCalledWith(user, "u2", "support");
    expect(auth.stopImpersonation).toHaveBeenCalledWith(user);
  });
});
