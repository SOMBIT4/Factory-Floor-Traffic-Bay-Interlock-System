# syntax=docker/dockerfile:1

# Same Node.js release as the host toolchain (.nvmrc) for reproducible behaviour.
ARG NODE_IMAGE=node:24.20.0-bookworm-slim

# ---- deps -------------------------------------------------------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# ---- build ------------------------------------------------------------------
FROM deps AS build
# NEXT_PUBLIC_* values are inlined into the browser bundle at BUILD time, so they are
# build arguments, not runtime environment variables. The browser runs on the host,
# so the URL must be host-reachable (e.g. http://localhost:4000), not the Compose
# service name.
ARG NEXT_PUBLIC_API_BASE_URL=http://localhost:4000
ENV NEXT_PUBLIC_API_BASE_URL=${NEXT_PUBLIC_API_BASE_URL} \
    NEXT_TELEMETRY_DISABLED=1
COPY . .
# public/ may be empty (and therefore absent in a fresh git clone); guarantee it exists
# so the runtime COPY below never fails.
RUN mkdir -p public && npm run build

# ---- runtime: standalone server, non-root -----------------------------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000
WORKDIR /app

# The standalone output contains server.js and only the node_modules it needs;
# static assets and public/ are not included and must be copied explicitly.
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public

USER node
EXPOSE 3000

HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["node", "server.js"]
