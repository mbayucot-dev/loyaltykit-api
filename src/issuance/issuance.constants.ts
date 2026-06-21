import { CampaignFrequency } from "@/generated/prisma/client";

export const ISSUANCE_QUEUE = "issuance";
// Planner job: validates a campaign and fans out one ISSUE_BATCH per member page.
export const ISSUE_CAMPAIGN = "issue-campaign";
// Worker job: issues rewards for a single bounded page of members.
export const ISSUE_BATCH = "issue-batch";
export const ISSUE_PAGE_SIZE = 500;
// ISSUE_BATCH jobs per worker. Bounded concurrency + small batches is what lets tenants interleave.
export const BATCH_CONCURRENCY = 5;

// Worker-level rate limiter: at most 50 batch jobs per second across this worker instance.
// Prevents a burst of freshly-enqueued batches from saturating the DB connection pool.
export const BATCH_RATE_LIMIT = { max: 50, duration: 1_000 } as const;

// Dead-letter queue: permanently failed jobs are moved here for inspection and replay.
// Shared with the outbox processor — any permanently failed BullMQ job ends up here.
export const DEAD_LETTER_QUEUE = "dead-letter";

export type IssueCampaignJob = { campaignId: string; tenantId: string };
// One page of members to issue. `period` is computed once by the planner so every batch of a
// run shares the same idempotency bucket regardless of when the worker picks it up.
export type IssueBatchJob = {
  campaignId: string;
  tenantId: string;
  period: string;
  memberIds: string[];
};

// Deterministic jobId so a planner retry can't double-enqueue the same page. No ':' — BullMQ
// disallows it in custom job ids.
export function batchJobId(campaignId: string, period: string, pageIndex: number): string {
  return `${campaignId}_${period}_b${pageIndex}`;
}

/**
 * The cadence bucket that goes into the RewardTransaction idempotency key. Because the
 * key is unique, re-running a campaign within the same bucket is a no-op:
 *   ONCE    → "once"     (ever)
 *   MONTHLY → "2026-06"  (per calendar month)
 *   YEARLY  → "2026"     (per year)
 */
export function periodKey(frequency: CampaignFrequency, now: Date): string {
  const year = now.getUTCFullYear();
  switch (frequency) {
    case CampaignFrequency.MONTHLY:
      return `${year}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    case CampaignFrequency.YEARLY:
      return `${year}`;
    case CampaignFrequency.ONCE:
    default:
      return "once";
  }
}

export function idempotencyKey(
  campaignId: string,
  memberId: string,
  rewardId: string,
  period: string,
): string {
  return `${campaignId}:${memberId}:${rewardId}:${period}`;
}
