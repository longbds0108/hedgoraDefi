# Hedgora keeper: a long-running worker, no inbound port.
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY keeper.mjs stork.mjs price-source.mjs ./
USER node
# Configuration comes from environment variables set on the host (see .env.example). No secrets in the image.
CMD ["node", "keeper.mjs"]
