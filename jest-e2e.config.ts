import type { Config } from "jest";

const config: Config = {
  moduleFileExtensions: ["js", "json", "ts"],
  rootDir: ".",
  testRegex: ".e2e-spec.ts$",
  transform: { "^.+\\.ts$": "ts-jest" },
  moduleNameMapper: { "^@/(.*)$": "<rootDir>/src/$1" },
  testEnvironment: "node",
  testTimeout: 30000,
  // Runs prisma migrate deploy + seed once before all suites so the DB is in the
  // right state even on a freshly-started container (globalSetup is plain JS to
  // avoid ts-jest bootstrapping in a separate worker context).
  globalSetup: "<rootDir>/test/jest-e2e.globalSetup.js",
  // Print which async resources prevent Jest from exiting so open handles are
  // visible and fixable rather than silently masked by forceExit.
  detectOpenHandles: true,
};

export default config;
