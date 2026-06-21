import "reflect-metadata";
import { RewardsController } from "./rewards.controller";
import { ConflictError, NotFoundError } from "@/common/errors/domain.error";
import { CaslAbilityFactory } from "@/casl/ability.factory";
import { CHECK_POLICIES_KEY, type PolicyHandler } from "@/casl/check-policies.decorator";
import { createRewardSchema } from "./dto/create-reward.dto";
import { updateRewardSchema } from "./dto/update-reward.dto";

const policyOf = (method: keyof RewardsController): PolicyHandler =>
  Reflect.getMetadata(CHECK_POLICIES_KEY, RewardsController.prototype[method] as object)[0];

describe("RewardsController", () => {
  const rewards = {
    findAll: jest.fn().mockResolvedValue("list"),
    create: jest.fn().mockResolvedValue("created"),
    update: jest.fn().mockResolvedValue("updated"),
    remove: jest.fn().mockResolvedValue(undefined),
  } as any;
  const c = new RewardsController(rewards);

  it("delegates list/create/update/remove", async () => {
    await c.findAll("1", "20");
    await c.create({ name: "x" } as any);
    await c.update("r1", { version: 0 } as any);
    await c.remove("r1");
    expect(rewards.findAll).toHaveBeenCalledWith(1, 20, undefined, undefined, undefined);
    expect(rewards.update).toHaveBeenCalledWith("r1", { version: 0 });
    expect(rewards.remove).toHaveBeenCalledWith("r1");
  });

  it("applies list defaults and passes search + sort + dir through", async () => {
    await c.findAll();
    expect(rewards.findAll).toHaveBeenCalledWith(1, 20, undefined, undefined, undefined);
    await c.findAll("2", "10", "gift", "name", "asc");
    expect(rewards.findAll).toHaveBeenCalledWith(2, 10, "gift", "name", "asc");
  });

  // Negative paths surfaced from the service.
  it("propagates 409 on a stale optimistic-lock update", async () => {
    rewards.update.mockRejectedValueOnce(new ConflictError("modified by another request"));
    await expect(c.update("r1", { version: 0 } as any)).rejects.toBeInstanceOf(ConflictError);
  });

  it("propagates 404 when the reward is missing", async () => {
    rewards.remove.mockRejectedValueOnce(new NotFoundError("Reward x not found"));
    await expect(c.remove("x")).rejects.toBeInstanceOf(NotFoundError);
  });

  // DTO validation — the superRefine rules that turn into 400s.
  it("rejects a POINTS reward without pointsValue", () => {
    const r = createRewardSchema.safeParse({
      name: "x",
      type: "POINTS",
      validFrom: "2026-01-01",
      validTo: "2026-12-31",
    });
    expect(r.success).toBe(false);
  });

  it("rejects a reward whose validTo is not after validFrom", () => {
    const r = createRewardSchema.safeParse({
      name: "x",
      type: "POINTS",
      pointsValue: 5,
      validFrom: "2026-12-31",
      validTo: "2026-01-01",
    });
    expect(r.success).toBe(false);
  });

  it("rejects an update DTO missing the required version", () => {
    expect(updateRewardSchema.safeParse({ name: "renamed" }).success).toBe(false);
  });

  // Route policy predicates — write actions are denied to a read-only MEMBER.
  describe("route policies", () => {
    const factory = new CaslAbilityFactory();
    const member = factory.build("MEMBER");
    const manager = factory.build("MANAGER");

    it("read allows MEMBER, writes forbid MEMBER but allow MANAGER", () => {
      expect(policyOf("findAll")(member)).toBe(true);
      expect(policyOf("create")(member)).toBe(false);
      expect(policyOf("update")(member)).toBe(false);
      expect(policyOf("remove")(member)).toBe(false);
      expect(policyOf("create")(manager)).toBe(true);
      expect(policyOf("update")(manager)).toBe(true);
      expect(policyOf("remove")(manager)).toBe(true);
    });
  });
});
