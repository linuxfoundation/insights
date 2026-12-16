# @lfx-insights/api

Standalone public API for LFX Insights. See [`docs/arch/PUBLIC_API_PLAN.md`](./docs/arch/PUBLIC_API_PLAN.md) for full architecture and rollout plan.

## Layout

- `src/` — Fastify service.
  - `versions/<prefix>/` — one folder per API version (`v1`, `v1-alpha`). Its `index.ts` is the plugin the registry mounts under that prefix.
  - `versions/v1-alpha/development/` — one route module per Development endpoint, loaded by `@fastify/autoload`. Every file in this folder must default-export a Fastify plugin that registers `/projects/:slug/development/<filename>`; nothing else belongs here. A helper or types file dropped next to the routes fails `app.ready()` and `tests/v1-alpha-autoload.test.ts`, on purpose. Adding an endpoint means adding one file here and one test; no list to edit.
  - `versions/v1-alpha/contributors/` — the same rules for Contributors endpoints, which register `/projects/:slug/contributors/<filename>`. The alpha plugin skips this folder until its first route exists.
  - `lib/` — shared helpers (`period.ts`, `errors.ts`); `schemas/` — shared TypeBox schemas; `clients/` — Tinybird client. Code used by more than one route goes in one of these, never in a `versions/` route folder.
- `docs/site/` — customer-facing VitePress + Scalar docs, built by `pnpm docs:build` and served by the web app at `/docs/api/` to logged-in users.
- `docs/arch/` — engineering planning: `PUBLIC_API_PLAN.md`, `CONTEXT.md`, ADRs, architecture review. Not part of the published site.

## Development

```sh
# from repo root
pnpm install --filter @lfx-insights/api

# local config: loaded by src/env.ts at startup
cp api/.env.dist api/.env

# start with hot reload
pnpm --filter @lfx-insights/api dev
```

`src/env.ts` loads `api/.env` at startup; variables already set in the environment take precedence, so deployments keep using real env vars.

## Authentication

Every route under `/v1` and `/v1-alpha` except `openapi.json` needs the Auth0 access token the Cloudflare Worker forwards ([ADR-0006](./docs/arch/adr/0006-pat-token-exchange-for-api-credentials.md), [ADR-0009](./docs/arch/adr/0009-api-key-required-for-all-requests.md)). Set `API_AUTH0_ISSUER_URL` to the token's exact `iss`, trailing slash included, and `API_AUTH0_AUDIENCE` to the public API's Auth0 identifier. `API_AUTH_DISABLED=true` skips verification for local development; readiness answers `503` while it is set, so a deployment never serves traffic with it.

Each request that reaches the API's data routes is tagged with the channel its token came through, read from the token's `client_id` claim, else `azp`: `mcp` when it is `API_AUTH0_MCP_CLIENT_ID`, the LFX MCP's token exchange client ([ADR-0027](./docs/arch/adr/0027-mcp-calls-insights-api-with-token-exchange.md)); `pat` when it is `API_AUTH0_PAT_CLIENT_ID`, the client the Worker exchanges PATs with; `other` for any other client; and `none` when no token signature was verified. A token rejected for an expired or mismatched claim still carries a signature the API verified, so its 401 is tagged with its channel. A 401 the Worker answers itself, such as for a revoked PAT, never reaches the API, so `auth.failures` and the other API metrics do not count it under any channel. Both client ids are optional: while one is unset, its traffic counts as `other`. Metrics never carry the client id itself.

## Rate limiting

Each LFID gets a number of requests per second over a sliding window, set by its tier (ADR-0023): premium when the Worker forwards an `x-tier` header, basic otherwise. Basic gets 5 requests per second and premium 100, in `src/rate-limit.ts`. Requests are counted in the Redis at `API_REDIS_URL`, and a rejected request is taken back out of the count, so a caller over the limit loses only the requests past it. Keys start with `insights-api:ratelimit:`, so the API can share the frontend's Redis. While Redis is unreachable, requests go through unlimited. The limit is skipped while `API_AUTH_DISABLED=true`, so local development needs no Redis.

## Caching

Successful GET responses are cached in the same Redis as the rate limit, under `insights-api:cache:` (ADR-0013, `src/response-cache.ts`). Categories, leaderboards and the OSS index are cached for 24 hours, collections are not cached so an edit shows on the next request, and every other route is cached for an hour, the same tiers as the frontend's `setup/caching.ts`. The contributors, development and popularity metrics of a collection are cached for an hour like their project versions, and they check that the collection is still public before the cache read. The key covers the route, its params, the query params the route declares and the build in `API_BUILD_SHA`, which the deploy workflow sets to the commit, so each deploy starts on fresh entries. The cache is read after auth, the rate limit and the tier check, so a cached response still counts against the caller's limit. Entries expire by TTL only, and each TTL tier stays under a 512 MiB budget (`CACHE_BUDGET_BYTES`, counting keys and Redis's per-key overhead), so callers asking for ever-new keys can't fill the Redis the frontend's sessions and rate limits live in: each tier keeps an index of its live entries (`insights-api:cache-index:<ttl>`) and a hash of their sizes and owners with the bytes they hold (`insights-api:cache-meta:<ttl>`), and a write past the budget evicts the tier's oldest entries. Each LFID may hold at most 1/16 of a tier (`CALLER_BUDGET_BYTES`, with its own index under `insights-api:cache-index:<ttl>:<lfid>`); past that, its own oldest entries are evicted first, so one caller asking for ever-new keys only churns its own share. A Lua script does the accounting and eviction in one step (`STORE_SCRIPT`), and skips a write that would need more than 200 evictions; `cache.evictions` and `cache.budget_skips` count what it did. `tests/response-cache-store.test.ts` runs it against the Redis in `API_TEST_REDIS_URL` and is skipped without one. When Redis is unreachable or slow, requests go to Tinybird. Without `API_REDIS_URL`, as in local development, nothing is cached. Each pod sends Tinybird at most 5 queries at once (`src/clients/tinybird.ts`), since the frontend shares it; the rest wait in the client's queue for up to 10 seconds, after which the request answers 503. Each LFID gets at most 2 of those queries at a time per pod, queued or running (`src/clients/caller-slots.ts`); its further queries wait in its own queue of 50 for up to 30 seconds, so one caller's fan-out never holds the whole shared queue. Postgres reads of the CM database get the same treatment in `src/clients/postgres.ts`: each LFID holds at most 2 of the pod's 20 pool connections at once, and up to 10 more of its queries wait for up to 5 seconds before the request answers 503. Once one query of a request fails, or its client disconnects, the request's queries still waiting are dropped. Series routes answer 400 when the period spans more than 1000 buckets at the requested `granularity` (`MAX_BUCKETS` in `src/lib/period.ts`).

### Redis memory

The API and the website share one Redis instance: the website's sessions, `auth:*` revocation markers, rate limits and route cache, and the API's rate limits and response cache. In production it is `redis-dpl` in the `insights` namespace, defined in `lf-insights-production/k8s/infra/redis.yaml` in crowd-kube. It runs with `maxmemory 12gb` and `maxmemory-policy noeviction`, and keeps no snapshot (`--save ""`). The 12 GiB splits up like this: the frontend stops writing route-cache entries once Redis holds 8 GiB (`NUXT_REDIS_CACHE_MAX_BYTES`), the two API cache tiers hold at most 1 GiB together, and the last 3 GiB covers sessions, revocation markers, rate-limit counters and what the frontend writes in the 10 seconds between its memory checks. With `noeviction`, Redis never drops a key to make room, so a revocation marker lasts until its TTL. At the cap, new writes fail instead, which is why the cache budgets stay well under it. The manifest sets the pod's memory limit to 16Gi, above `maxmemory`, so Redis reaches its own cap before the kernel kills it: a kill would lose every key, revocation markers included.

## Telemetry

The API reports to the Datadog agent on its node through `dd-trace`, as the other services in its cluster do (ADR-0024). `src/instrumentation.ts` loads ahead of the app through `node --import`, as the `start` script and the Dockerfile do, and stays off until `DD_AGENT_HOST` is set; the standard `DD_*` variables configure the rest, with `insights-api` as the default service name. Each request is a `fastify.request` trace named by route template, which gives APM latency, hits and errors per endpoint, and its root span carries the caller's LFID as `usr.id`, their tier as `usr.tier` and their channel (see [Authentication](#authentication)) as `usr.channel`. Each Tinybird pipe call is a `tinybird.query` span named by pipe. Health probes are not traced. Custom metrics go to DogStatsD under `insights.api.` with low-cardinality tags, since Datadog bills each tag combination: `request.count` and `request.duration` by `endpoint`, `version`, `status_class`, `tier` and `channel`; `tinybird.duration` by `pipe` and `status_class`; `tinybird.errors` by `pipe` and `error_type`; `postgres.duration` by `query_name` and `outcome` (`ok`, `error`, or `rejected` when the caller queue refused the query); `ratelimit.rejections` by `tier`, `endpoint` and `channel`; `auth.failures` by `reason` and `channel`; `cache.lookups` by `endpoint` and `result` (`hit`, `miss`, `bypass`); `cache.budget_skips` and `cache.evictions` by `endpoint`; and the Tinybird queue's `concurrency` by `state` (`active`, `queued`, `limit`). Logs stay on stdout, and `dd-trace` adds `dd.trace_id` and `dd.span_id` to each line. `API_LOG_LEVEL` sets the lowest level logged (`debug`, `info`, `warn` or `error`), `info` by default, and applies to the Tinybird client's events too. To print spans locally, build, then run `DD_AGENT_HOST=127.0.0.1 DD_TRACE_EXPERIMENTAL_EXPORTER=log pnpm start`.

## Deployment

A merge to `main` deploys the API to production through the Public API Deploy workflow (`.github/workflows/public-api-deploy.yaml`) when `api/`, the libs it builds from, or the lockfile differ from the commit the `production-api` environment last deployed successfully, so a failed or superseded deploy is retried by the next run. Every new pod must then answer `200` on `/health/ready`, or the workflow rolls the deployment back. Each run is recorded under the `production-api` environment in the repository's Deployments.

## Scripts

| Command           | Description                                                                     |
| ----------------- | ------------------------------------------------------------------------------- |
| `pnpm dev`        | Start with hot reload via `tsx watch`                                           |
| `pnpm start`      | Run compiled output                                                             |
| `pnpm build`      | Compile TypeScript to `dist/`                                                   |
| `pnpm docs:dev`   | Export the spec and run the docs site (`docs/site`) with hot reload             |
| `pnpm docs:build` | Export the spec and build the docs site that the web app serves at `/docs/api/` |
| `pnpm tsc-check`  | Type check without emit                                                         |
| `pnpm test`       | Run Vitest tests                                                                |

Linting and formatting run from the repo root with `pnpm lint` (oxlint) and `pnpm format` (oxfmt), not from this package.
