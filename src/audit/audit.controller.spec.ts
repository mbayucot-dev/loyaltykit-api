import { AuditController } from "./audit.controller";

describe("AuditController", () => {
  it("delegates to the service", () => {
    const audit = { list: jest.fn().mockReturnValue([{ id: "a1" }]) } as any;
    const c = new AuditController(audit);
    c.list("Member", "m1");
    expect(audit.list).toHaveBeenCalledWith("Member", "m1");
  });
});
