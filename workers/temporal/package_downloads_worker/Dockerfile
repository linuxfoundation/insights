FROM node:24-alpine AS builder

RUN apk add --no-cache python3 make g++

WORKDIR /usr/insights/app
RUN npm install -g corepack@latest && corepack enable pnpm && corepack prepare pnpm@10.12.4 --activate

COPY ./package.json ./pnpm-workspace.yaml ./pnpm-lock.yaml ./
RUN pnpm fetch --ignore-scripts

COPY ./submodules ./submodules
COPY ./workers/temporal/base ./workers/temporal/base
COPY ./workers/temporal/package_downloads_worker ./workers/temporal/package_downloads_worker
COPY ./libs/postgres-client ./libs/postgres-client

RUN pnpm i --frozen-lockfile
RUN pnpm --filter @lfx-insights/postgres-client build

FROM node:24-bookworm-slim AS runner

WORKDIR /usr/insights/app
RUN npm install -g corepack@latest && corepack enable pnpm && corepack prepare pnpm@10.12.4 --activate && apt update && apt install -y ca-certificates --no-install-recommends && rm -rf /var/lib/apt/lists/*

COPY --from=builder /usr/insights/app/node_modules ./node_modules
COPY --from=builder /usr/insights/app/submodules ./submodules
COPY --from=builder /usr/insights/app/workers ./workers
COPY --from=builder /usr/insights/app/libs ./libs
