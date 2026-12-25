# Next.js standalone — Node 24 (matches App Service / GitHub Actions)
FROM node:26-alpine AS base

FROM base AS deps
WORKDIR /app
RUN apk add --no-cache libc6-compat
COPY package.json package-lock.json ./
COPY vendor/pairing ./vendor/pairing
RUN npm ci --ignore-scripts

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# NEXT_PUBLIC_* is inlined at `next build`. Empty ARG omits WalletConnect;
# injected + ungated Smart Wallet still ship.
ARG NEXT_PUBLIC_FEED_MEDIA_URL
ARG NEXT_PUBLIC_CONVERSATION_URL
ARG NEXT_PUBLIC_LIVE_URL
ARG NEXT_PUBLIC_INGEST_URL
ARG NEXT_PUBLIC_TURN_URL
ENV NEXT_PUBLIC_FEED_MEDIA_URL=$NEXT_PUBLIC_FEED_MEDIA_URL
ENV NEXT_PUBLIC_CONVERSATION_URL=$NEXT_PUBLIC_CONVERSATION_URL
ENV NEXT_PUBLIC_LIVE_URL=$NEXT_PUBLIC_LIVE_URL
ENV NEXT_PUBLIC_INGEST_URL=$NEXT_PUBLIC_INGEST_URL
ENV NEXT_PUBLIC_TURN_URL=$NEXT_PUBLIC_TURN_URL
ARG NEXT_PUBLIC_MEDIA_URL
ENV NEXT_PUBLIC_MEDIA_URL=$NEXT_PUBLIC_MEDIA_URL
ARG NEXT_PUBLIC_CONTACTS_URL
ENV NEXT_PUBLIC_CONTACTS_URL=$NEXT_PUBLIC_CONTACTS_URL
ARG NEXT_PUBLIC_VAULT_URL
ENV NEXT_PUBLIC_VAULT_URL=$NEXT_PUBLIC_VAULT_URL
ARG NEXT_PUBLIC_GRANTS_URL
ENV NEXT_PUBLIC_GRANTS_URL=$NEXT_PUBLIC_GRANTS_URL
ARG NEXT_PUBLIC_FORUMS_URL
ENV NEXT_PUBLIC_FORUMS_URL=$NEXT_PUBLIC_FORUMS_URL
ARG NEXT_PUBLIC_DEVICE_URL
ENV NEXT_PUBLIC_DEVICE_URL=$NEXT_PUBLIC_DEVICE_URL
ARG NEXT_PUBLIC_LINKED_URL
ENV NEXT_PUBLIC_LINKED_URL=$NEXT_PUBLIC_LINKED_URL
ARG NEXT_PUBLIC_OIDC_ISSUER
ENV NEXT_PUBLIC_OIDC_ISSUER=$NEXT_PUBLIC_OIDC_ISSUER
ARG NEXT_PUBLIC_MEDIA_TENANT_ID
ENV NEXT_PUBLIC_MEDIA_TENANT_ID=$NEXT_PUBLIC_MEDIA_TENANT_ID
ARG NEXT_PUBLIC_SEED_PEER_URL
ENV NEXT_PUBLIC_SEED_PEER_URL=$NEXT_PUBLIC_SEED_PEER_URL
ARG NEXT_PUBLIC_WC_PROJECT_ID
ENV NEXT_PUBLIC_WC_PROJECT_ID=$NEXT_PUBLIC_WC_PROJECT_ID
ARG SOURCE_REVISION
ENV APP_BUILD_REVISION=$SOURCE_REVISION
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && node scripts/export-public-pages.mjs
RUN ./node_modules/.bin/esbuild scripts/s3rch-visor-forum-reporter.ts scripts/s3rch-squad-agent.ts \
    --bundle --platform=node --target=node24 --format=esm --external:gun \
    --outdir=forum-agent --out-extension:.js=.mjs

FROM base AS runner
ARG VERSION=dev
ARG SOURCE_REVISION
ENV APP_BUILD_REVISION=$SOURCE_REVISION
LABEL org.opencontainers.image.title="s3r.ch" \
      org.opencontainers.image.version="${VERSION}" \
      org.opencontainers.image.revision="${SOURCE_REVISION}" \
      org.opencontainers.image.source="https://github.com/FyberLabs/s3r.ch"
WORKDIR /app
RUN apk add --no-cache libc6-compat
ENV NODE_ENV=production
ENV PORT=8080
ENV HOSTNAME=0.0.0.0

RUN addgroup --system --gid 1001 nodejs \
  && adduser --system --uid 1001 nextjs

COPY --from=builder /app/public ./public
COPY --from=builder /app/.next/public-pages /app/edge-assets
COPY --from=builder /app/edge/public-pages.mjs /app/edge-entry.mjs
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder /app/forum-agent ./forum-agent

RUN mkdir -p /app/data && chown nextjs:nodejs /app/data /app/public/feed-cache
ENV GUN_FILE=/app/data/radata
ENV GUN_SNAPSHOT=/app/data/snapshot.json

# Persistent data belongs to the seed peer.
VOLUME /app/data
USER nextjs
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/version.json').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.js"]
