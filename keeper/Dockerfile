# Hedgora keeper: a long-running worker, no inbound port.
FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
# Every local module start.mjs, keeper.mjs and feed-refresher.mjs import (test/dockerfile.test.mjs checks this list).
COPY start.mjs keeper.mjs stork.mjs price-source.mjs rpc-urls.mjs feed-refresher.mjs deployment.mjs alerts.mjs oracle-watch.mjs policy-index.mjs ./
# The v5 manifest the keeper reads its addresses from (keeper/scripts/sync-deployment.mjs fills it after the v5 deploy).
COPY deployments ./deployments
USER node
# Configuration comes from environment variables set on the host (see .env.example). No secrets in the image.
# start.mjs runs keeper.mjs by default; HEDGORA_ROLE=feed-refresher runs the feed refresher instead (a second service
# from the same image, README "Feed refresher on Railway").
CMD ["node", "start.mjs"]
