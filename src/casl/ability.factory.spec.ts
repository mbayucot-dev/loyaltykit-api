import { CaslAbilityFactory } from "./ability.factory";
import { GrantEffect } from "@/generated/prisma/client";

const factory = new CaslAbilityFactory();

describe("CaslAbilityFactory", () => {
  it("ADMIN can manage everything", () => {
    const a = factory.build("ADMIN");
    expect(a.can("manage", "all")).toBe(true);
    expect(a.can("delete", "User")).toBe(true);
  });

  it("MANAGER manages domain entities but not Users", () => {
    const a = factory.build("MANAGER");
    expect(a.can("create", "Campaign")).toBe(true);
    expect(a.can("update", "Member")).toBe(true);
    expect(a.can("manage", "User")).toBe(false);
    expect(a.can("read", "User")).toBe(true);
  });

  it("MEMBER is read-only on the domain", () => {
    const a = factory.build("MEMBER");
    expect(a.can("read", "Reward")).toBe(true);
    expect(a.can("create", "Reward")).toBe(false);
  });

  it("ALLOW override grants extra ability", () => {
    const a = factory.build("MEMBER", [
      { action: "create", subject: "Campaign", effect: GrantEffect.ALLOW },
    ]);
    expect(a.can("create", "Campaign")).toBe(true);
  });

  it("DENY override revokes ability even when the role allows it", () => {
    const a = factory.build("MANAGER", [
      { action: "delete", subject: "Reward", effect: GrantEffect.DENY },
    ]);
    expect(a.can("delete", "Reward")).toBe(false);
    expect(a.can("update", "Reward")).toBe(true);
  });
});
