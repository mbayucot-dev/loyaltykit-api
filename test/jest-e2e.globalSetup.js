/**
 * Jest e2e global setup — runs once before all test suites.
 *
 * Resets the local test database, applies the latest schema revision, and seeds
 * the data that app.e2e-spec.ts depends on (acme/globex tenants, admin@acme.com, etc.).
 *
 * Prerequisites: postgres (localhost:5433) and redis (localhost:6379) must already
 * be running. Start them with:  docker compose up -d postgres redis
 */
"use strict";

require("dotenv/config");
const { execSync } = require("child_process");

const exec = (cmd) => execSync(cmd, { stdio: "inherit", cwd: process.cwd() });

function assertSafeTestDatabase() {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Refusing to reset the e2e database unless NODE_ENV=test.");
  }

  const rawUrl = process.env.DIRECT_URL || process.env.DATABASE_URL;
  if (!rawUrl) {
    throw new Error("DIRECT_URL or DATABASE_URL is required for e2e database setup.");
  }

  const url = new URL(rawUrl);
  const allowedHosts = new Set(["localhost", "127.0.0.1", "postgres"]);
  if (!allowedHosts.has(url.hostname) || url.pathname !== "/loyaltykit_dev") {
    throw new Error(
      `Refusing to reset non-local e2e database ${url.hostname}${url.pathname}. ` +
        "Expected localhost/127.0.0.1/postgres and /loyaltykit_dev.",
    );
  }
}

module.exports = async function globalSetup() {
  assertSafeTestDatabase();

  // Start every e2e run from a deterministic schema so authz/tenant-isolation
  // tests cannot inherit roles, grants, audit rows, or domain data from prior runs.
  exec("npx prisma migrate reset --force");
  exec("npx prisma db seed");
};
