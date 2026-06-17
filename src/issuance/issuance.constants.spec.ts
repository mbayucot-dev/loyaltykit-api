import { CampaignFrequency } from "@/generated/prisma/client";
import { batchJobId, idempotencyKey, periodKey } from "./issuance.constants";

const now = new Date("2026-06-10T00:00:00Z");

describe("periodKey", () => {
  it("buckets by cadence", () => {
    expect(periodKey(CampaignFrequency.ONCE, now)).toBe("once");
    expect(periodKey(CampaignFrequency.MONTHLY, now)).toBe("2026-06");
    expect(periodKey(CampaignFrequency.YEARLY, now)).toBe("2026");
  });
});

describe("idempotencyKey", () => {
  it("joins the parts deterministically", () => {
    expect(idempotencyKey("c1", "m1", "r1", "2026-06")).toBe("c1:m1:r1:2026-06");
  });
});

describe("batchJobId", () => {
  it("is deterministic per (campaign, period, page) and uses no ':'", () => {
    expect(batchJobId("c1", "2026-06", 0)).toBe("c1_2026-06_b0");
    expect(batchJobId("c1", "once", 3)).toBe("c1_once_b3");
    expect(batchJobId("c1", "2026-06", 0)).not.toContain(":"); // BullMQ disallows ':' in job ids
  });
});
