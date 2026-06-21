# --- Build stage: install all deps, generate Prisma client, compile TS ---
FROM node:22-alpine AS builder
WORKDIR /app

# bcrypt needs build toolchain on alpine
RUN apk add --no-cache python3 make g++

COPY package*.json ./
RUN npm ci

COPY prisma ./prisma
RUN npx prisma generate

COPY . .
RUN npm run build

# --- Migration stage: run `prisma migrate deploy` as an isolated one-shot job.
# Uses the full (unpruned) node_modules so the `prisma` CLI devDep is available.
# In Compose/K8s, run this as a separate Job/service with DIRECT_URL; let it exit
# before starting the app pods so the app role never needs owner-level DB access. ---
FROM node:22-alpine AS migrate
WORKDIR /app
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/package.json ./package.json
CMD ["npx", "prisma", "migrate", "deploy"]

# --- Runtime stage: minimal image with only production deps ---
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Run as a non-root user
RUN addgroup -S nodejs && adduser -S nestjs -G nodejs

# Copy full node_modules from builder, then prune devDeps in-place.
# The prisma CLI (devDep) is intentionally removed here — migrations run in the
# `migrate` stage above, so the runtime image never needs owner DB access.
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
RUN npm prune --omit=dev

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma

USER nestjs
EXPOSE 4001

# Readiness probe — only healthy once DB + Redis are reachable.
HEALTHCHECK --interval=10s --timeout=5s --retries=5 \
  CMD wget -qO- http://localhost:4001/api/health/ready || exit 1

# Migrations are NOT run here. Use the `migrate` stage (or a K8s init-container)
# before deploying app pods.
CMD ["node", "dist/main"]
