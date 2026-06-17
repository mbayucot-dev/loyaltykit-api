import { TenantsController } from "./tenants.controller";

describe("TenantsController", () => {
  const tenants = {
    getMine: jest.fn().mockResolvedValue({ id: "t1" }),
    updateMine: jest.fn().mockResolvedValue({ id: "t1" }),
    softDelete: jest.fn().mockResolvedValue(undefined),
    restore: jest.fn().mockResolvedValue({ id: "t1" }),
  } as any;
  const c = new TenantsController(tenants);
  const user = { isPlatformAdmin: true } as any;

  it("delegates get/update/delete/restore", async () => {
    await c.getMine();
    await c.updateMine({ name: "x" } as any);
    await c.remove(user, "t1");
    await c.restore(user, "t1");
    expect(tenants.updateMine).toHaveBeenCalledWith({ name: "x" });
    expect(tenants.softDelete).toHaveBeenCalledWith(user, "t1");
    expect(tenants.restore).toHaveBeenCalledWith(user, "t1");
  });
});
