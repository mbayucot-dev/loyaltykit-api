// Name of the BullMQ queue that carries relayed outbox events.
export const OUTBOX_QUEUE = "outbox";

// A claimed-but-unprocessed event is eligible for re-claim after this lease expires,
// so a relay/worker crash can't strand an event forever.
export const CLAIM_LEASE_MS = 30_000;

// How many events the relay claims per tick.
export const RELAY_BATCH_SIZE = 50;

export type OutboxJob = {
  id: string;
  tenantId: string;
  eventType: string;
  payload: unknown;
};
