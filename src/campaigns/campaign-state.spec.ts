import { CampaignStatus } from "@/generated/prisma/client";
import { assertTransition, nextStatuses } from "./campaign-state";
import { TransitionError } from "@/common/errors/domain.error";

describe("campaign-state", () => {
  it("allows legal transitions", () => {
    expect(() => assertTransition(CampaignStatus.DRAFT, CampaignStatus.ACTIVE)).not.toThrow();
    expect(() => assertTransition(CampaignStatus.ACTIVE, CampaignStatus.PAUSED)).not.toThrow();
    expect(() => assertTransition(CampaignStatus.ACTIVE, CampaignStatus.ENDED)).not.toThrow();
    expect(() => assertTransition(CampaignStatus.PAUSED, CampaignStatus.ACTIVE)).not.toThrow();
  });

  it("rejects illegal transitions", () => {
    expect(() => assertTransition(CampaignStatus.DRAFT, CampaignStatus.ENDED)).toThrow(
      TransitionError,
    );
    expect(() => assertTransition(CampaignStatus.ENDED, CampaignStatus.ACTIVE)).toThrow(
      TransitionError,
    );
  });

  it("exposes next statuses", () => {
    expect(nextStatuses(CampaignStatus.DRAFT)).toEqual([CampaignStatus.ACTIVE]);
    expect(nextStatuses(CampaignStatus.ENDED)).toEqual([]);
  });
});
