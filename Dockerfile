# syntax=docker/dockerfile:1

ARG NODE_VERSION=24

FROM node:${NODE_VERSION}-bookworm-slim AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    CHECKPOINT_DISABLE=1
# Prisma's CLI (migrate deploy at startup) detects the platform via OpenSSL.
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl \
    && rm -rf /var/lib/apt/lists/*

# Full dependency tree for the build (postinstall runs `prisma7 generate --config prisma7.config.ts`).
FROM base AS deps
COPY package.json package-lock.json prisma7.config.ts ./
COPY prisma ./prisma
RUN npm ci

# Runtime dependencies: Prisma CLI for migrations, tsx + argon2 for the seed.
FROM base AS prod-deps
COPY package.json package-lock.json prisma7.config.ts ./
COPY prisma ./prisma
RUN npm ci --omit=dev && npm cache clean --force

FROM base AS build
# Optional stable key for encrypted Server Action references. Passing the same
# value at runtime avoids "Failed to find Server Action" after a rebuild. When
# empty, Next generates a per-build key and embeds it in the standalone output.
ARG NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=
ENV NEXT_SERVER_ACTIONS_ENCRYPTION_KEY=${NEXT_SERVER_ACTIONS_ENCRYPTION_KEY}
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Build-only placeholder: the runtime stage receives the real secret from the
# deployment environment; this value is never copied into the runtime image.
ARG DATABASE_URL=postgresql://build:build@127.0.0.1:5432/build?schema=public
ARG BETTER_AUTH_URL=http://localhost:3000
ENV DATABASE_URL=$DATABASE_URL
ENV BETTER_AUTH_URL=$BETTER_AUTH_URL
ENV BETTER_AUTH_SECRET=build-only-not-a-production-secret-000000
RUN npm run db:generate && npm run build

FROM base AS runtime
ARG APP_VERSION=dev
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    APP_VERSION=${APP_VERSION} \
    PATH=/app/node_modules/.bin:${PATH}

COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/generated ./generated
COPY package.json prisma7.config.ts tsconfig.json ./
COPY prisma ./prisma
COPY lib/auth/credential-account.ts ./lib/auth/credential-account.ts
COPY lib/auth/password.ts ./lib/auth/password.ts
COPY lib/auth/policy.ts ./lib/auth/policy.ts
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/entrypoint

# Create both host-compatible and legacy document roots. Compose overrides
# these paths explicitly; named volumes inherit node ownership and the sentinel.
RUN mkdir -p /data/documents /data/staging /data/quarantine \
    && mkdir -p /app/storage/documents /app/storage/staging /app/storage/quarantine \
    && touch /app/storage/documents/.healthcheck \
    && touch /data/documents/.healthcheck \
    && chown -R node:node /app/storage \
    && chown -R node:node /data

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]

ENTRYPOINT ["entrypoint"]
CMD ["node", "server.js"]
