import { randomBytes } from "crypto";

// Crockford-ish base32 (no I/L/O/U to avoid ambiguity) — human-readable tracking codes.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Generate a prefixed alphanumeric reference code, e.g. refCode("MBR") → "MBR-7F3K9Q2A". */
export function refCode(prefix: string, length = 8): string {
  const bytes = randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[bytes[i] % ALPHABET.length];
  return `${prefix}-${out}`;
}

// Per-entity prefixes used across the platform.
export const REF_PREFIX = {
  tenant: "TNT",
  member: "MBR",
  reward: "RWD",
  campaign: "CMP",
  transaction: "TXN",
} as const;
