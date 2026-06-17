export type SortDir = "asc" | "desc";

/** Coerce an untrusted page param to a safe 1-based integer (defaults to 1). */
export function parsePage(raw: string | number | undefined): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

/** Coerce an untrusted limit param to [1, max], defaulting on garbage. Prevents an
 *  unbounded `take` (a `?limit=1000000` DoS) and NaN/negative Prisma errors. */
export function parseLimit(raw: string | number | undefined, max = 100, fallback = 20): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(Math.floor(n), max);
}

/** Build a safe Prisma `orderBy` from untrusted query params: only whitelisted columns are
 *  honored, otherwise fall back to the default. Prevents arbitrary orderBy injection. */
export function parseSort(
  sort: string | undefined,
  dir: string | undefined,
  allowed: readonly string[],
  fallback: Record<string, SortDir>,
): Record<string, SortDir> {
  const direction: SortDir = dir === "asc" ? "asc" : "desc";
  if (sort && allowed.includes(sort)) return { [sort]: direction };
  return fallback;
}
