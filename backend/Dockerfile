# syntax=docker/dockerfile:1

# Same Node.js release as the host toolchain (.nvmrc) for reproducible behaviour.
ARG NODE_IMAGE=node:24.20.0-bookworm-slim

# ---- deps: full dependency tree (needed to compile TypeScript) -------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---- build: compile TypeScript to dist/ ------------------------------------
FROM deps AS build
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# ---- prod-deps: runtime dependencies only ----------------------------------
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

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
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

# Run node directly (not via npm) so SIGTERM reaches the graceful-shutdown handler.
CMD ["node", "dist/server.js"]
