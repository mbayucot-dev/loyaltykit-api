import { StaffController } from "./staff.controller";

function make() {
  const staff: any = {
    listStaff: jest.fn().mockResolvedValue([]),
    catalog: jest.fn().mockReturnValue({ actions: [], subjects: [], roles: [] }),
    updateRole: jest.fn().mockResolvedValue({ id: "u2" }),
    setGrants: jest.fn().mockResolvedValue([]),
  };
  return { controller: new StaffController(staff), staff };
}

describe("StaffController", () => {
  it("lists staff", () => {
    const { controller, staff } = make();
    controller.list();
    expect(staff.listStaff).toHaveBeenCalled();
  });

  it("returns the catalog", () => {
    const { controller, staff } = make();
    controller.catalog();
    expect(staff.catalog).toHaveBeenCalled();
  });

  it("updates a role", () => {
    const { controller, staff } = make();
    controller.updateRole("u2", { role: "MANAGER" } as any);
    expect(staff.updateRole).toHaveBeenCalledWith("u2", { role: "MANAGER" });
  });

  it("sets grants", () => {
    const { controller, staff } = make();
    const dto = { grants: [] } as any;
    controller.setGrants("u2", dto);
    expect(staff.setGrants).toHaveBeenCalledWith("u2", dto);
  });
});
