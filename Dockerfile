# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

FROM base AS deps
COPY package.json package-lock.json ./
RUN npm ci

# Full source and dev tools: used for migrations, create-admin, and import-worker
FROM deps AS tools
COPY . .
# Prisma config needs a value here; no database is contacted
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npx prisma generate
RUN mkdir -p /app/uploads /app/backups && chown -R node:node /app/uploads /app/backups
ENV NODE_ENV=production
USER node

FROM tools AS builder
USER root
ENV NODE_ENV=production
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build npm run build

FROM base AS runner
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static
RUN mkdir -p /app/uploads /app/backups && chown -R node:node /app/uploads /app/backups
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "server.js"]
