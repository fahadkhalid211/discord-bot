# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: skip ffmpeg-static's postinstall, which downloads a ~70MB binary from
# GitHub and can hang for many minutes on a VPS. The image uses apt's ffmpeg instead
# (FFMPEG_PATH below). esbuild (used by tsx for the bot) is the only script we need.
# The cache mount keeps npm's download cache between builds, so rebuilds are fast.
# Flaky links to registry.npmjs.org: fewer parallel connections, generous timeouts, and the
# whole install retried up to 5 times. Each attempt reuses what earlier ones already
# downloaded (cache mount), so a dropped connection (ECONNRESET) only costs the missing files.
RUN --mount=type=cache,target=/root/.npm \
    npm config set maxsockets 4 \
 && npm config set fetch-retries 5 \
 && npm config set fetch-retry-mintimeout 20000 \
 && npm config set fetch-retry-maxtimeout 120000 \
 && npm config set fetch-timeout 600000 \
 && ok=0; for i in 1 2 3 4 5; do \
      if npm ci --ignore-scripts --no-audit --no-fund; then ok=1; break; fi; \
      echo "npm ci failed (attempt $i of 5), retrying in 15s..."; sleep 15; \
    done; \
    [ "$ok" = 1 ] && npm rebuild esbuild

FROM node:22-bookworm-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:22-bookworm-slim AS runner
WORKDIR /app

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV FFMPEG_PATH=/usr/bin/ffmpeg

COPY --from=builder /app/package.json /app/package-lock.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
COPY --from=builder /app/src ./src
COPY --from=builder /app/scripts ./scripts
COPY --from=builder /app/next.config.mjs /app/tsconfig.json ./

RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 3000
CMD ["npm", "run", "start"]
