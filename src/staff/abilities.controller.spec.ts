import { AbilitiesController } from "./abilities.controller";
import { CaslAbilityFactory } from "@/casl/ability.factory";

describe("AbilitiesController", () => {
  it("returns the current user's role and effective rules", async () => {
    const prisma: any = { permissionGrant: { findMany: jest.fn().mockResolvedValue([]) } };
    const controller = new AbilitiesController(prisma, new CaslAbilityFactory());
    const res = await controller.mine({ id: "u1", role: "ADMIN" } as any);
    expect(res.role).toBe("ADMIN");
    expect(Array.isArray(res.rules)).toBe(true);
    expect(res.rules.length).toBeGreaterThan(0);
  });
});
