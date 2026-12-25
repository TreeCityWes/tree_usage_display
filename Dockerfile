# TreeCity.Dev Usage Monitor — companion server image.
#
#   docker build -t treecity-usage-monitor .
#   docker run -d -p 43127:43127 -v monitor-data:/data --env-file .env treecity-usage-monitor
#
# All persistent state (store.json, secrets.json, auth.json) lives in /data —
# keep that volume, and know that its backups contain your credentials.

FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM node:22-alpine AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
ENV NEXT_OUTPUT=standalone
RUN npm run build && node scripts/standalone-runtimes.mjs

FROM node:22-alpine AS run
WORKDIR /app
ENV NODE_ENV=production \
    STORE_DIR=/data \
    HOSTNAME=0.0.0.0 \
    PORT=43127
# server.js serves public/ and .next/static itself once they sit inside the
# standalone folder (see Next's `output: standalone` docs). Only what server.js
# needs comes out of standalone: the tracer can copy loose repo files into it
# (the same allowlist as scripts/phone-bundle.mjs).
COPY --from=build /app/.next/standalone/server.js /app/.next/standalone/package.json ./
COPY --from=build /app/.next/standalone/.next ./.next
COPY --from=build /app/.next/standalone/node_modules ./node_modules
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 43127
CMD ["node", "server.js"]
