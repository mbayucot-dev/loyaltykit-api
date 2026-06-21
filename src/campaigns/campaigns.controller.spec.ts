import "reflect-metadata";
import { CampaignsController } from "./campaigns.controller";
import {
  ConflictError,
  NotFoundError,
  TransitionError,
  ValidationError,
} from "@/common/errors/domain.error";
import { CaslAbilityFactory } from "@/casl/ability.factory";
import { CHECK_POLICIES_KEY, type PolicyHandler } from "@/casl/check-policies.decorator";
import { createCampaignSchema } from "./dto/create-campaign.dto";
import { updateCampaignStatusSchema } from "./dto/update-status.dto";

const policyOf = (method: keyof CampaignsController): PolicyHandler =>
  Reflect.getMetadata(CHECK_POLICIES_KEY, CampaignsController.prototype[method] as object)[0];

describe("CampaignsController", () => {
  const campaigns = {
    findAll: jest.fn().mockResolvedValue("list"),
    findOne: jest.fn().mockResolvedValue({ id: "c1", tenantId: "t1" }),
    create: jest.fn().mockResolvedValue("created"),
    update: jest.fn().mockResolvedValue("updated"),
    updateStatus: jest.fn().mockResolvedValue("status"),
    previewAudience: jest.fn().mockResolvedValue({ count: 3 }),
    remove: jest.fn().mockResolvedValue(undefined),
  } as any;
  const issuance = { enqueueCampaign: jest.fn().mockResolvedValue(undefined) } as any;
  const c = new CampaignsController(campaigns, issuance);

  it("delegates CRUD + preview", async () => {
    await c.findAll("1", "20");
    await c.findOne("c1");
    await c.create({} as any);
    await c.update("c1", { version: 0 } as any);
    await c.updateStatus("c1", { status: "ACTIVE", version: 0 } as any);
    await c.preview({ birthMonth: 6 } as any);
    await c.remove("c1");
    expect(campaigns.updateStatus).toHaveBeenCalledWith("c1", "ACTIVE", 0);
    expect(campaigns.previewAudience).toHaveBeenCalledWith({ birthMonth: 6 });
  });

  it("applies list defaults and passes search + sort + dir through", async () => {
    await c.findAll();
    expect(campaigns.findAll).toHaveBeenCalledWith(1, 20, undefined, undefined, undefined);
    await c.findAll("3", "15", "summer", "status", "asc");
    expect(campaigns.findAll).toHaveBeenCalledWith(3, 15, "summer", "status", "asc");
  });

  it("run validates ownership then enqueues issuance", async () => {
    const res = await c.run("c1");
    expect(campaigns.findOne).toHaveBeenCalledWith("c1");
    expect(issuance.enqueueCampaign).toHaveBeenCalledWith("c1", "t1");
    expect(res).toEqual({ enqueued: true });
  });

  // Negative paths surfaced from the service (mapped to status by the global filter).
  it("propagates 404 from findOne", async () => {
    campaigns.findOne.mockRejectedValueOnce(new NotFoundError("Campaign x not found"));
    await expect(c.findOne("x")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("propagates 422 on an illegal status transition", async () => {
    campaigns.updateStatus.mockRejectedValueOnce(new TransitionError("DRAFT -> ENDED not allowed"));
    await expect(
      c.updateStatus("c1", { status: "ENDED", version: 0 } as any),
    ).rejects.toBeInstanceOf(TransitionError);
  });

  it("propagates 409 on a stale optimistic-lock update", async () => {
    campaigns.update.mockRejectedValueOnce(new ConflictError("modified by another request"));
    await expect(c.update("c1", { version: 0 } as any)).rejects.toBeInstanceOf(ConflictError);
  });

  it("does not enqueue issuance when run's ownership check 404s", async () => {
    campaigns.findOne.mockRejectedValueOnce(new NotFoundError("Campaign x not found"));
    issuance.enqueueCampaign.mockClear();
    await expect(c.run("x")).rejects.toBeInstanceOf(NotFoundError);
    expect(issuance.enqueueCampaign).not.toHaveBeenCalled();
  });

  // ValidationError from the service (rewards in another tenant) maps to 400.
  it("propagates a ValidationError when rewards do not exist", async () => {
    campaigns.create.mockRejectedValueOnce(new ValidationError("One or more rewards do not exist"));
    await expect(c.create({} as any)).rejects.toBeInstanceOf(ValidationError);
  });

  // DTO validation — the superRefine rules that become 400s.
  it("rejects a campaign whose endsAt is not after startsAt", () => {
    const r = createCampaignSchema.safeParse({
      name: "x",
      frequency: "ONCE",
      startsAt: "2026-12-31",
      endsAt: "2026-01-01",
      rewardIds: ["r1"],
    });
    expect(r.success).toBe(false);
  });

  it("rejects a campaign with no rewards attached", () => {
    const r = createCampaignSchema.safeParse({
      name: "x",
      frequency: "ONCE",
      startsAt: "2026-01-01",
      endsAt: "2026-12-31",
      rewardIds: [],
    });
    expect(r.success).toBe(false);
  });

  it("rejects a campaign with maxAge < minAge", () => {
    const r = createCampaignSchema.safeParse({
      name: "x",
      frequency: "ONCE",
      minAge: 40,
      maxAge: 20,
      startsAt: "2026-01-01",
      endsAt: "2026-12-31",
      rewardIds: ["r1"],
    });
    expect(r.success).toBe(false);
  });

  it("rejects a status DTO with an unknown status value", () => {
    expect(updateCampaignStatusSchema.safeParse({ status: "BOGUS", version: 0 }).success).toBe(
      false,
    );
  });

  // Route policy predicates — read vs. write split.
  describe("route policies", () => {
    const factory = new CaslAbilityFactory();
    const member = factory.build("MEMBER");
    const manager = factory.build("MANAGER");

    it("read endpoints allow MEMBER; write endpoints forbid MEMBER but allow MANAGER", () => {
      expect(policyOf("findAll")(member)).toBe(true);
      expect(policyOf("findOne")(member)).toBe(true);
      expect(policyOf("preview")(member)).toBe(true);
      expect(policyOf("create")(member)).toBe(false);
      expect(policyOf("update")(member)).toBe(false);
      expect(policyOf("updateStatus")(member)).toBe(false);
      expect(policyOf("run")(member)).toBe(false);
      expect(policyOf("remove")(member)).toBe(false);
      expect(policyOf("create")(manager)).toBe(true);
      expect(policyOf("updateStatus")(manager)).toBe(true);
      expect(policyOf("run")(manager)).toBe(true);
      expect(policyOf("remove")(manager)).toBe(true);
    });
  });
});
