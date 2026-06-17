.PHONY: install dev-up dev-stop dev-down migrate seed api db redis-cli

# Local dev infra (Postgres + Redis) via compose; the API runs on the host (`make api`).
# The containerized API lives behind the compose `prod` profile.
COMPOSE := docker compose

install:
	npm install

dev-up:
	$(COMPOSE) up -d
	@echo "Waiting for services..."
	@sleep 2
	@echo "Postgres + Redis ready"

dev-stop:
	$(COMPOSE) stop

dev-down:
	$(COMPOSE) down -v

migrate:
	npx prisma migrate dev

seed:
	npx prisma db seed

api:
	npm run start:dev

db:
	$(COMPOSE) exec postgres psql -U loyaltykit -d loyaltykit_dev

redis-cli:
	$(COMPOSE) exec redis redis-cli
