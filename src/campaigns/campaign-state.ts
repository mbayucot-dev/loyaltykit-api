import { CampaignStatus } from "@/generated/prisma/client";
import { TransitionError } from "@/common/errors/domain.error";

// Valid transitions: key = from, value = allowed targets.
const TRANSITIONS: Record<CampaignStatus, CampaignStatus[]> = {
  DRAFT: [CampaignStatus.ACTIVE],
  ACTIVE: [CampaignStatus.PAUSED, CampaignStatus.ENDED],
  PAUSED: [CampaignStatus.ACTIVE, CampaignStatus.ENDED],
  ENDED: [],
};

export function assertTransition(from: CampaignStatus, to: CampaignStatus): void {
  if (!TRANSITIONS[from].includes(to)) {
    throw new TransitionError(
      `Cannot transition campaign from ${from} to ${to}. Allowed: ${TRANSITIONS[from].join(", ") || "none"}`,
    );
  }
}

export function nextStatuses(from: CampaignStatus): CampaignStatus[] {
  return TRANSITIONS[from];
}
