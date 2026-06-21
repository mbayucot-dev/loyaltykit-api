import { Prisma } from "@/generated/prisma/client";

export type AudienceFilter = {
  minAge?: number | null;
  maxAge?: number | null;
  birthMonth?: number | null;
};

// Same calendar date, `years` earlier.
function subYears(now: Date, years: number): Date {
  return new Date(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate());
}

/**
 * Translates typed audience filters into an indexable Prisma `where`. Age bounds are
 * converted to birthDate ranges so filtering happens in SQL (never in memory):
 *   - at least minAge  → born on/before (now - minAge years)
 *   - at most  maxAge  → born after     (now - (maxAge + 1) years)
 */
export function audienceWhere(
  tenantId: string,
  f: AudienceFilter,
  now: Date,
): Prisma.MemberWhereInput {
  const where: Prisma.MemberWhereInput = { tenantId };

  if (f.birthMonth != null) where.birthMonth = f.birthMonth;

  const birthDate: Prisma.DateTimeFilter = {};
  if (f.minAge != null) birthDate.lte = subYears(now, f.minAge);
  if (f.maxAge != null) birthDate.gt = subYears(now, f.maxAge + 1);
  if (birthDate.lte || birthDate.gt) where.birthDate = birthDate;

  return where;
}
