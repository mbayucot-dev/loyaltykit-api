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

# Prune to production dependencies for the runtime image
RUN npm prune --omit=dev

# --- Runtime stage: minimal image with only what's needed to run ---
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Run as a non-root user
RUN addgroup -S nodejs && adduser -S nestjs -G nodejs

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/package.json ./package.json

USER nestjs
EXPOSE 4001

# Readiness probe — only healthy once DB + Redis are reachable.
HEALTHCHECK --interval=10s --timeout=5s --retries=5 \
  CMD wget -qO- http://localhost:4001/api/health/ready || exit 1

# Apply migrations on boot, then start the compiled server.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main"]
