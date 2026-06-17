// Flag registry + code defaults. Each flag can be overridden per-environment via
// `FF_<SCREAMING_SNAKE>` (e.g. FF_MANUAL_ISSUANCE=off).
export const FEATURE_FLAGS = {
  manualIssuance: true, // POST /campaigns/:id/run ("run now")
} as const;

export type FeatureFlag = keyof typeof FEATURE_FLAGS;

export function envKeyFor(flag: FeatureFlag): string {
  return "FF_" + flag.replace(/([A-Z])/g, "_$1").toUpperCase();
}
