# syntax=docker/dockerfile:1

# Same Node.js release as the host toolchain (.nvmrc) for reproducible behaviour.
ARG NODE_IMAGE=node:24.20.0-bookworm-slim

# ---- deps: full dependency tree (TypeScript compiler, Prisma CLI, tsx) ------
FROM ${NODE_IMAGE} AS deps
# Disable install-time and CLI telemetry (Prisma checkpoint, Scarf analytics in swagger-ui-dist).
ENV CHECKPOINT_DISABLE=1 \
    SCARF_ANALYTICS=false \
    PRISMA_HIDE_UPDATE_MESSAGE=1 \
    NPM_CONFIG_UPDATE_NOTIFIER=false
# Prisma's schema engine (used by `migrate deploy`) detects the OpenSSL version via the
# openssl binary; slim images do not ship it.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---- build: generate the Prisma client and compile TypeScript to dist/ ------
# Also the image of the one-shot `migrate` Compose service (Prisma CLI + migrations + seed).
FROM deps AS build
COPY tsconfig.json tsconfig.build.json prisma.config.ts ./
COPY prisma ./prisma
COPY src ./src
RUN npm run build
# The migrate service runs unprivileged; it only reads the root-owned files built above.
USER node

# ---- prod-deps: runtime dependencies only ----------------------------------
# --omit=optional: the Prisma CLI is an *optional* peer of @prisma/client, so npm would otherwise
#   install it and its tooling (Studio, PGlite, TypeScript; ~340 MB) in production. The generated
#   client needs only @prisma/client's runtime and the pg adapter; migrations run in the
#   `migrate` service. (pg's optional pg-cloudflare targets Cloudflare Workers; unused here.)
# --ignore-scripts: no runtime dependency needs an install script; this also skips the Scarf
#   analytics postinstall.
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund

# ---- runtime: minimal, non-root ---------------------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000
WORKDIR /app

# package.json is required at runtime: it declares "type": "module" for dist/*.js.
COPY --chown=node:node package.json ./
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist

# The official image ships an unprivileged "node" user.
USER node
EXPOSE 4000

# Slim images have no curl/wget, so the probe uses Node's built-in fetch.
# /api/health returns 503 when the database is unreachable, so the container reports unhealthy.
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

# Run node directly (not via npm) so SIGTERM reaches the graceful-shutdown handler.
CMD ["node", "dist/server.js"]
