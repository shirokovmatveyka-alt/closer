FROM node:24-bookworm-slim AS base
WORKDIR /opt/closer
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates openssl && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM base AS sources
COPY --chown=node:node . .

FROM sources AS migration
USER node
CMD ["npm","run","migrate"]

FROM sources AS api-build
RUN npm run generate && npm run build:api && npm prune --omit=dev --no-audit --no-fund

FROM node:24-bookworm-slim AS api
WORKDIR /opt/closer
ENV NODE_ENV=production
COPY --chown=node:node --from=api-build /opt/closer/node_modules node_modules
COPY --chown=node:node --from=api-build /opt/closer/dist/server dist/server
USER node
EXPOSE 4000
CMD ["node","dist/server/apps/api/src/main.js"]

FROM sources AS web-build
ARG VITE_BOT_USERNAME
ENV VITE_BOT_USERNAME=${VITE_BOT_USERNAME}
RUN npm run build:web

FROM nginx:1.28-alpine AS web
COPY infra/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --chown=nginx:nginx --from=web-build /opt/closer/dist/web/ /usr/share/nginx/html/

# Bothost can mount the Git checkout at /app when the container starts.
FROM sources AS bothost
RUN npm run generate && npm run build:api && npm run build:web && chmod -R a+rX dist
ENV NODE_ENV=production DEV_AUTH=false CLOSER_WEB_ROOT=/opt/closer/dist/web
USER node
EXPOSE 4000
CMD ["/bin/sh","-c","./node_modules/.bin/prisma migrate deploy && exec node dist/server/apps/api/src/main.js"]
