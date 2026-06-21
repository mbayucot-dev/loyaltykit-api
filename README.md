# 🎟️ loyaltykit-api

A **multi-tenant loyalty & rewards platform API** built with
[NestJS](https://nestjs.com) + [Prisma](https://www.prisma.io) on PostgreSQL and
Redis. Tenants run their own loyalty programs — members, point issuance,
campaigns, and redeemable rewards — with strict data isolation, role-based
access, and a real-time layer for staff/member messaging.

Tech stack: NestJS 11 · Prisma 7 · PostgreSQL 17 · Redis 7 · TypeScript · Socket.IO · BullMQ · CASL · Zod · Jest · Docker.

The frontend ([`loyaltykit-app`](../loyaltykit-app), Next.js) is a separate
project that deploys to Vercel and talks to this API.

## Features

- **Tenant isolation at the database** via **PostgreSQL Row-Level Security** — the runtime connects as the restricted `loyaltykit_app` role, and every request/job sets the active tenant before tenant-scoped queries.
- **Transactional outbox** for reliable event publishing, drained by a background relay.
- **Tenant-scoped idempotency** so retried issuance/redemption requests can't double-apply.
- **Single writer for `Member.pointsBalance`**: the issuance worker hands computed deltas to `LoyaltyService`, and a daily reconciliation cron detects and reports balance drift.
- **Campaign issuance fan-out**: campaign-driven point issuance fans out to members through a BullMQ worker, applying grouped deltas in a single update.
- **Observability**: structured logging (Pino), Prometheus metrics, OpenTelemetry tracing, Sentry error reporting, and Terminus health checks. Each is a no-op until its env var is set.
- **JWT auth** with short-lived access tokens + rotating, revocable refresh tokens (hashed at rest, `bcrypt`).
- **RBAC via [CASL](https://casl.js.org)**: `ADMIN` / `MANAGER` / `MEMBER` roles, a platform-admin flag for cross-tenant access, and per-user `ALLOW`/`DENY` permission grants layered on top of the role baseline.
- **Members**, **rewards**, and **campaigns** managed per tenant, with manual and campaign-driven **point issuance** and **reward transactions** recorded as an append-only ledger with integrity constraints and indexes.
- Human-readable **reference codes** for tenants and records (e.g. `TNT-7F3K9Q2A`).
- **WebSocket gateways** (Socket.IO) for staff ↔ member chat, scaled across instances with the **Redis adapter**, plus **BullMQ** (Redis) for background jobs.
- **Audit log** of sensitive actions and **rate limiting** (`@nestjs/throttler`) backed by Redis.
- `helmet`, `gzip` compression, and CORS locked to the configured frontend origin.
- Request/response validation with **Zod** (`nestjs-zod`); the same schemas generate the OpenAPI spec.

## Quickstart

Requires **Node.js 22+** and **Docker** (for local Postgres + Redis).

```bash
cd loyaltykit-api
cp .env.example .env      # adjust secrets as needed (JWT_SECRET must be ≥ 32 chars)
make install              # npm install
make dev-up               # start Postgres + Redis containers
make migrate              # apply Prisma migrations
make seed                 # seed demo tenants, users, and rewards
make api                  # nest start --watch  →  http://localhost:4001
```

- Swagger UI: http://localhost:4001/docs
- Health: http://localhost:4001/api/health

Seeded logins (all use password `password123`): `admin@acme.com`,
`manager@acme.com`, `member@acme.com`, `user@globex.com`.

Useful targets:

```bash
make db                   # psql into the dev database
make redis-cli            # redis-cli into the dev Redis
make dev-stop             # stop containers (keep data)
make dev-down             # stop + remove volumes (wipe data)
```

## API / Usage

The API is served under a global `/api` prefix with URI versioning (default `v1`):

| Endpoint | Purpose |
|---|---|
| `/api/v1/...` | Versioned REST resources (auth, tenants, members, rewards, campaigns, issuance, transactions, …) |
| `/docs` | Swagger / OpenAPI UI |
| `/api/health` | Liveness/readiness probe (unversioned, stable for orchestrators) |
| `/api/metrics` | Prometheus metrics |

## Testing

```bash
npm test                  # unit tests (Jest)
npm run test:cov          # with coverage (80% threshold)
npm run test:e2e          # end-to-end tests; global setup resets the local test DB, migrates, and seeds
```

## Configuration

Copy `.env.example` to `.env` and adjust as needed.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Runtime connection as the RLS-enforced `loyaltykit_app` role |
| `DIRECT_URL` | Owner connection for migrations + seed (bypasses RLS) |
| `REDIS_URL` | Redis connection for jobs, sockets, and rate limiting |
| `JWT_SECRET` | Signing secret for access tokens (must be ≥ 32 chars) |
| `JWT_EXPIRES_IN` | Access-token lifetime (e.g. `15m`) |
| `PORT` | HTTP port the API listens on |
| `FRONTEND_URL` | Allowed CORS origin for the frontend |
| `LOG_LEVEL` | Pino log level (e.g. `info`) |
| `SENTRY_DSN` | Optional — Sentry project DSN to enable error reporting |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Optional — OTLP collector endpoint to enable OpenTelemetry export |
| `FF_<FLAG>` | Optional — `true`/`false` override for an in-code feature-flag default |

### Production

The included `Dockerfile` builds a slim, non-root runtime image. Migrations run
as a separate one-shot `migrate` stage/service with the owner `DIRECT_URL`; the
API runtime starts without owner DB access. The `docker-compose.yml` `prod`
profile additionally runs the API behind **PgBouncer** (transaction pooling) so
a multi-instance deployment can't exhaust Postgres connections:

```bash
docker compose --profile prod up --build
```

In production, inject `JWT_SECRET`, `METRICS_TOKEN`, database passwords, and
other secrets from a secret manager. Point `DATABASE_URL` at the pooler
(`?pgbouncer=true`) as `loyaltykit_app`; keep `DIRECT_URL` only on the migration
job so app pods never have owner-level DB credentials.

## License

MIT — see [LICENSE](LICENSE).
