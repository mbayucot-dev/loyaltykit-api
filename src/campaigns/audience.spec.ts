import { audienceWhere } from "./audience";

const now = new Date("2026-06-10T00:00:00Z");

describe("audienceWhere", () => {
  it("scopes by tenant with no filters", () => {
    expect(audienceWhere("t1", {}, now)).toEqual({ tenantId: "t1" });
  });

  it("filters by birth month", () => {
    expect(audienceWhere("t1", { birthMonth: 6 }, now)).toEqual({ tenantId: "t1", birthMonth: 6 });
  });

  it("translates minAge to a birthDate upper bound", () => {
    const where = audienceWhere("t1", { minAge: 21 }, now);
    expect((where.birthDate as any).lte).toEqual(new Date(2005, 5, 10)); // born on/before 2005
    expect((where.birthDate as any).gt).toBeUndefined();
  });

  it("translates maxAge to a birthDate lower bound", () => {
    const where = audienceWhere("t1", { maxAge: 25 }, now);
    expect((where.birthDate as any).gt).toEqual(new Date(2000, 5, 10)); // born after now-26y
  });

  it("combines min and max age bounds", () => {
    const where = audienceWhere("t1", { minAge: 21, maxAge: 25 }, now);
    expect((where.birthDate as any).lte).toBeDefined();
    expect((where.birthDate as any).gt).toBeDefined();
  });
});
