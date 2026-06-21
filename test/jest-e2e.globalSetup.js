/**
 * Jest e2e global setup — runs once before all test suites.
 *
 * Ensures the target database is at the latest schema revision and has seed data
 * that app.e2e-spec.ts depends on (acme/globex tenants, admin@acme.com, etc.).
 *
 * Prerequisites: postgres (localhost:5433) and redis (localhost:6379) must already
 * be running. Start them with:  docker compose up -d postgres redis
 */
"use strict";

const { execSync } = require("child_process");

const exec = (cmd) => execSync(cmd, { stdio: "inherit", cwd: process.cwd() });

module.exports = async function globalSetup() {
  // prisma migrate deploy uses DIRECT_URL (owner connection) from .env — this also
  // creates the loyaltykit_app role and enables RLS policies on the first run.
  exec("npx prisma migrate deploy");

  // Seed is idempotent (upsert). app.e2e-spec.ts logs in with admin@acme.com, so
  // this must run even on a fresh DB.
  exec("npx prisma db seed");
};
