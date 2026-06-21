import "reflect-metadata";
import { MembersController } from "./members.controller";
import { ConflictError, NotFoundError } from "@/common/errors/domain.error";
import { CaslAbilityFactory } from "@/casl/ability.factory";
import { CHECK_POLICIES_KEY, type PolicyHandler } from "@/casl/check-policies.decorator";
import { createMemberSchema } from "./dto/create-member.dto";

// Pull the @CheckPolicies predicate off a route the same way PoliciesGuard does at runtime,
// so we exercise the controller's own policy expression — not a re-derived copy.
const policyOf = (method: keyof MembersController): PolicyHandler =>
  Reflect.getMetadata(CHECK_POLICIES_KEY, MembersController.prototype[method] as object)[0];

describe("MembersController", () => {
  const members = {
    findAll: jest.fn().mockResolvedValue("list"),
    create: jest.fn().mockResolvedValue("created"),
    update: jest.fn().mockResolvedValue("updated"),
    remove: jest.fn().mockResolvedValue(undefined),
  } as any;
  const c = new MembersController(members);

  it("coerces query params and passes search + sort + dir through", async () => {
    await c.findAll("2", "5", "ali", "email", "asc");
    expect(members.findAll).toHaveBeenCalledWith(2, 5, "ali", "email", "asc");
  });

  it("applies query defaults when params are omitted", async () => {
    await c.findAll();
    expect(members.findAll).toHaveBeenCalledWith(1, 20, undefined, undefined, undefined);
  });

  it("delegates create/update/remove", async () => {
    await c.create({ email: "a@b.com" } as any);
    await c.update("m1", {} as any);
    await c.remove("m1");
    expect(members.create).toHaveBeenCalled();
    expect(members.update).toHaveBeenCalledWith("m1", {});
    expect(members.remove).toHaveBeenCalledWith("m1");
  });

  // Negative paths: the controller propagates service errors (the filter maps them to status).
  it("propagates 409 on duplicate-email create", async () => {
    members.create.mockRejectedValueOnce(new ConflictError("dup"));
    await expect(c.create({ email: "a@b.com" } as any)).rejects.toBeInstanceOf(ConflictError);
  });

  it("propagates 404 when updating a missing member", async () => {
    members.update.mockRejectedValueOnce(new NotFoundError("Member x not found"));
    await expect(c.update("x", {} as any)).rejects.toBeInstanceOf(NotFoundError);
  });

  it("propagates 404 when deleting a missing member", async () => {
    members.remove.mockRejectedValueOnce(new NotFoundError("Member x not found"));
    await expect(c.remove("x")).rejects.toBeInstanceOf(NotFoundError);
  });

  // DTO validation (the ZodValidationPipe source) — bad input is a 400 before the service runs.
  it("rejects a create DTO with a malformed email", () => {
    expect(
      createMemberSchema.safeParse({ email: "not-an-email", birthDate: "1990-01-01" }).success,
    ).toBe(false);
  });

  it("rejects a create DTO missing the required birthDate", () => {
    expect(createMemberSchema.safeParse({ email: "a@b.com" }).success).toBe(false);
  });

  // Route policy predicates (@CheckPolicies) — a staff MEMBER may read but not write.
  describe("route policies", () => {
    const factory = new CaslAbilityFactory();
    const member = factory.build("MEMBER");
    const admin = factory.build("ADMIN");

    it("read allows MEMBER, write actions forbid MEMBER but allow ADMIN", () => {
      expect(policyOf("findAll")(member)).toBe(true);
      expect(policyOf("create")(member)).toBe(false);
      expect(policyOf("update")(member)).toBe(false);
      expect(policyOf("remove")(member)).toBe(false);
      expect(policyOf("create")(admin)).toBe(true);
      expect(policyOf("update")(admin)).toBe(true);
      expect(policyOf("remove")(admin)).toBe(true);
    });
  });
});
