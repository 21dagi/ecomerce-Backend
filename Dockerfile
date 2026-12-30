# The API and the background worker. One image: GIBE_ROLE says which one runs.
#   docker build -t gibe-api .
FROM node:24-bookworm-slim AS base
WORKDIR /app
ENV CI=true
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN corepack install

FROM base AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

FROM base AS packages
RUN pnpm install --frozen-lockfile --prod

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
# Coolify checks the API's health with curl from inside the container.
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*
COPY --from=packages /app/node_modules ./node_modules
COPY package.json ./
COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
COPY data/maps/places.tsv.gz ./data/maps/places.tsv.gz
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/gibe
USER node
EXPOSE 4000
ENTRYPOINT ["gibe"]
