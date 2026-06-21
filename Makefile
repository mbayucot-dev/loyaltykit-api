.PHONY: install dev-up dev-stop dev-down \
        generate migrate seed reset \
        api build lint format typecheck \
        test test-e2e \
        db redis-cli

# Local dev infra (Postgres + Redis) via compose; the API runs on the host (`make api`).
# The containerized API lives behind the compose `prod` profile.
COMPOSE := docker compose

# ---------------------------------------------------------------------------
# Infrastructure
# ---------------------------------------------------------------------------

install:
	npm install

dev-up:
	$(COMPOSE) up -d postgres redis

dev-stop:
	$(COMPOSE) stop

# Removes containers and volumes — wipes the local database.
dev-down:
	$(COMPOSE) down -v

db:
	$(COMPOSE) exec postgres psql -U loyaltykit -d loyaltykit_dev

redis-cli:
	$(COMPOSE) exec redis redis-cli

# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------

generate:
	npm run prisma:generate

# Apply pending migrations (safe for production; never drops data).
migrate:
	npx prisma migrate deploy

seed:
	npx prisma db seed

# Drop + recreate schema, apply all migrations, and seed.
# Requires the owner DIRECT_URL — local dev only.
reset:
	npx prisma migrate reset --force

# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------

api:
	npm run start:dev

build:
	npm run build

lint:
	npm run lint

format:
	npm run format

typecheck:
	npm run typecheck

# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------

test:
	npm test -- --runInBand

# Start services, then run the full e2e suite.
# jest-e2e.globalSetup.js handles migrate-reset + seed automatically.
test-e2e: dev-up
	npm run test:e2e
