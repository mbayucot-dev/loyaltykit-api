import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { FEATURE_FLAGS, envKeyFor, type FeatureFlag } from "./feature-flags";

@Injectable()
export class FeatureFlagsService {
  constructor(private readonly config: ConfigService) {}

  // Resolution order: env override (FF_*) → code default.
  isEnabled(flag: FeatureFlag): boolean {
    const override = this.config.get<string>(envKeyFor(flag));
    if (override !== undefined) return ["1", "true", "on", "yes"].includes(override.toLowerCase());
    return FEATURE_FLAGS[flag];
  }

  // Snapshot of all flags (handy for a /flags endpoint or client bootstrap).
  all(): Record<FeatureFlag, boolean> {
    const out = {} as Record<FeatureFlag, boolean>;
    for (const flag of Object.keys(FEATURE_FLAGS) as FeatureFlag[])
      out[flag] = this.isEnabled(flag);
    return out;
  }
}
