import { isElevated } from "./role.util";

describe("isElevated", () => {
  it("treats ADMIN and MANAGER as elevated", () => {
    expect(isElevated("ADMIN")).toBe(true);
    expect(isElevated("MANAGER")).toBe(true);
  });

  it("treats MEMBER and unknown roles as not elevated", () => {
    expect(isElevated("MEMBER")).toBe(false);
    expect(isElevated("GUEST")).toBe(false);
  });
});
