import { validateEnv } from "./env.validation";

const base = {
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  JWT_SECRET: "a-real-secret-that-is-long-enough-32x",
  FRONTEND_URL: "https://app.example.com",
};

describe("validateEnv", () => {
  it("applies defaults and parses a valid config", () => {
    const env = validateEnv(base);
    expect(env.PORT).toBe(4001);
    expect(env.NODE_ENV).toBe("development");
    expect(env.REDIS_URL).toBe("redis://localhost:6379");
  });

  it("throws on an invalid config (short JWT_SECRET)", () => {
    expect(() => validateEnv({ ...base, JWT_SECRET: "short" })).toThrow(
      /Invalid environment configuration/,
    );
  });

  it("allows placeholder secret + localhost frontend outside production", () => {
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: "development",
        JWT_SECRET: "change-me-min-32-chars-in-production",
        FRONTEND_URL: "http://localhost:4000",
      }),
    ).not.toThrow();
  });

  it("rejects the placeholder JWT_SECRET in production", () => {
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: "production",
        JWT_SECRET: "change-me-min-32-chars-in-production",
      }),
    ).toThrow(/JWT_SECRET/);
  });

  it("rejects a localhost FRONTEND_URL in production", () => {
    expect(() =>
      validateEnv({ ...base, NODE_ENV: "production", FRONTEND_URL: "http://localhost:4000" }),
    ).toThrow(/FRONTEND_URL/);
  });

  it("accepts a hardened production config", () => {
    // A hardened prod config sets a real secret, a non-localhost frontend, and a metrics token
    // (all three production guards must be satisfied).
    expect(() =>
      validateEnv({ ...base, NODE_ENV: "production", METRICS_TOKEN: "prod-metrics-token" }),
    ).not.toThrow();
  });
});
