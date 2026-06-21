import "reflect-metadata";
import { TransactionsController } from "./transactions.controller";
import { CaslAbilityFactory } from "@/casl/ability.factory";
import { CHECK_POLICIES_KEY, type PolicyHandler } from "@/casl/check-policies.decorator";

const policyOf = (method: keyof TransactionsController): PolicyHandler =>
  Reflect.getMetadata(CHECK_POLICIES_KEY, TransactionsController.prototype[method] as object)[0];

describe("TransactionsController", () => {
  const transactions = { findAll: jest.fn().mockResolvedValue("list") } as any;
  const c = new TransactionsController(transactions);

  it("coerces paging and passes filters", async () => {
    await c.findAll("2", "10", "c1", "m1", "alice", "VOUCHER", "asc");
    expect(transactions.findAll).toHaveBeenCalledWith(2, 10, {
      campaignId: "c1",
      memberId: "m1",
      search: "alice",
      type: "VOUCHER",
      dir: "asc",
    });
  });

  it("defaults paging and passes undefined filters when omitted", async () => {
    await c.findAll();
    expect(transactions.findAll).toHaveBeenCalledWith(1, 20, {
      campaignId: undefined,
      memberId: undefined,
      search: undefined,
      type: undefined,
      dir: undefined,
    });
  });

  it("propagates service errors to the caller", async () => {
    transactions.findAll.mockRejectedValueOnce(new Error("db down"));
    await expect(c.findAll()).rejects.toThrow("db down");
  });

  // Route policy predicate — staff roles can read the ledger; a per-user DENY grant
  // revokes it (the guard would then forbid the request).
  describe("route policy", () => {
    const factory = new CaslAbilityFactory();
    it("allows read for staff roles but honors a DENY override", () => {
      expect(policyOf("findAll")(factory.build("MEMBER"))).toBe(true);
      expect(policyOf("findAll")(factory.build("MANAGER"))).toBe(true);
      const denied = factory.build("MEMBER", [
        { action: "read", subject: "RewardTransaction", effect: "DENY" as any },
      ]);
      expect(policyOf("findAll")(denied)).toBe(false);
    });
  });
});
