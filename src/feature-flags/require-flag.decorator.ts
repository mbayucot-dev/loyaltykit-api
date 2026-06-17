import { SetMetadata } from "@nestjs/common";
import type { FeatureFlag } from "./feature-flags";

export const FLAG_KEY = "feature_flag";

// Gate a route behind a feature flag. Enforced by FeatureFlagGuard.
export const RequireFlag = (flag: FeatureFlag) => SetMetadata(FLAG_KEY, flag);
