import { FeatureFlagsService } from "./feature-flags.service";

function make(env: Record<string, string> = {}) {
  const config: any = { get: (k: string) => env[k] };
  return new FeatureFlagsService(config);
}

describe("FeatureFlagsService", () => {
  it("uses the code default when no override is set", () => {
    expect(make().isEnabled("manualIssuance")).toBe(true);
  });

  it("honors an env override (off)", () => {
    expect(make({ FF_MANUAL_ISSUANCE: "off" }).isEnabled("manualIssuance")).toBe(false);
    expect(make({ FF_MANUAL_ISSUANCE: "false" }).isEnabled("manualIssuance")).toBe(false);
  });

  it("honors an env override (on)", () => {
    expect(make({ FF_MANUAL_ISSUANCE: "true" }).isEnabled("manualIssuance")).toBe(true);
    expect(make({ FF_MANUAL_ISSUANCE: "1" }).isEnabled("manualIssuance")).toBe(true);
  });

  it("snapshots all flags", () => {
    expect(make().all()).toEqual({ manualIssuance: true });
  });
});
