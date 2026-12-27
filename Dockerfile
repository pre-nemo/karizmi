FROM node:24-bookworm-slim AS workspace
WORKDIR /app
COPY package*.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

FROM workspace AS build
RUN npm ci
COPY packages/shared packages/shared
COPY apps apps
RUN npm run build && npm run typecheck

FROM workspace AS api
RUN npm ci --omit=dev -w @karizmi/api -w @karizmi/shared && npm cache clean --force
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY --from=build /app/apps/api/dist apps/api/dist
COPY apps/api/migrations apps/api/migrations
WORKDIR /app/apps/api
RUN mkdir data && chown node:node data
USER node
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4000
EXPOSE 4000
CMD ["node", "dist/server.js"]

FROM caddy:2-alpine AS web
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/dist /srv/web
ENV API_UPSTREAM=api:4000
EXPOSE 8080
