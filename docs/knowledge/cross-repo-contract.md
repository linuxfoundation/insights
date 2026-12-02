---
type: contract
slug: contract-insights-cdp
name: Cross-repo contract between Insights and CDP
repo: insights
owner: Insights team
depends_on: [sys-cdp, flow-activities]
used_by: [sys-insights, runbook-local-setup]
sources:
  - init-submodules.sh
  - pnpm-workspace.yaml
  - frontend/server/utils/db.ts
  - frontend/server/utils/temporal.ts
  - api/src/clients/postgres.ts
  - api/src/clients/tinybird.ts
  - workers/temporal/base/src/worker.ts
---

# Cross-repo contract: insights and crowd.dev

LFX Insights depends on the Community Data Platform (CDP, `linuxfoundation/crowd.dev`) across four
surfaces. None of them is a versioned API. This page records what the two repositories actually
share, so a change on either side can be made deliberately rather than discovered in production.

Insights owns this page because it owns the submodule pin, the sparse checkout, the init script
and the deploy workflows, and because breakage lands here first.

| Surface             | Direction                                  | Coupling                                                 |
| ------------------- | ------------------------------------------ | -------------------------------------------------------- |
| Shared library code | insights imports from CDP                  | Source, through a git submodule                          |
| CDP Postgres        | insights reads **and writes**              | Direct SQL from three components, no API in between      |
| Tinybird            | insights reads pipes and writes `mentions` | Named pipe endpoints and one shared datasource schema    |
| Temporal            | insights starts CDP workflows              | Workflow names, task queues, arguments and payload codec |

## 1. Shared library code

`submodules/crowd.dev` is a git submodule of `linuxfoundation/crowd.dev`. Its libraries are
linked into the pnpm workspace by `pnpm-workspace.yaml` as `@crowd/*` packages.

`CrowdDotDev/crowd.dev` is an older name that GitHub redirects to `linuxfoundation/crowd.dev`.
The submodule and `init-submodules.sh` use the canonical name, so the redirect is not trusted.

The checkout is **sparse**. `init-submodules.sh` fetches `services/archetypes`,
`services/base.tsconfig.json`, and eighteen libraries: `audit-logs`, `common`,
`common_services`, `data-access-layer`, `database`, `integrations`, `logging`, `nango`,
`opensearch`, `questdb`, `queue`, `redis`, `slack`, `snowflake`, `telemetry`, `temporal`,
`test-kit`, `types`. Nothing else from CDP is on disk, its documentation included.

CDP packages take shared versions from `catalog:`. The `catalog` in insights'
`pnpm-workspace.yaml` supplies them, so it has to list every name those packages use.

### Direct imports

Only `workers/` imports `@crowd/*`; `api/`, `frontend/` and `libs/` import none of it. The
entire direct import surface:

| Package                     | Symbols                                                      |
| --------------------------- | ------------------------------------------------------------ |
| `@crowd/archetype-standard` | `Config`, `Service`                                          |
| `@crowd/database`           | `DbStore`, `getDbConnection`                                 |
| `@crowd/logging`            | `Logger`, `LogLevel`, `getServiceChildLogger`                |
| `@crowd/telemetry`          | default export                                               |
| `@crowd/temporal`           | `getDataConverter`                                           |
| `@crowd/slack`              | `SlackChannel`, `SlackPersona`, `sendSlackNotificationAsync` |

A change to any symbol in that table is a breaking change for insights.

### Transitive runtime dependencies

`@crowd/common`, `@crowd/types`, `@crowd/opensearch`, `@crowd/queue` and `@crowd/redis` are
declared by worker packages but imported nowhere in insights source. They are still loaded at
runtime through the packages above: `@crowd/temporal`, for example, imports `IS_DEV_ENV` and
`SERVICE` from `@crowd/common` in `services/libs/temporal/src/index.ts`.

So the contract is wider than the direct import table. An incompatible change inside any of
these packages can break insights workers without touching a single insights import. When
assessing a CDP change, check what the directly imported packages themselves pull in, not only
the table above.

### Pin behaviour

The repository records a fixed submodule commit, and every build uses it. `init-submodules.sh`
reads the gitlink for `submodules/crowd.dev` from the index, fetches exactly that commit from
`linuxfoundation/crowd.dev`, and fails if the checkout is any other commit. It prints the pinned
sha, so a deploy log shows which CDP commit an image was built from.
`.github/workflows/production-deploy.yaml`, `staging-deploy.yaml` and the worker jobs of
`public-api-deploy.yaml` run that script.

A CDP change reaches insights only through a pin bump, which is an insights commit and goes
through review. The worker Dockerfiles install with `--frozen-lockfile`, so a bump that changes a
`package.json` in the sparse set must regenerate the lockfile in the same commit. To bump:

```sh
git -C submodules/crowd.dev fetch --depth 1 origin <sha>
git -C submodules/crowd.dev checkout --detach FETCH_HEAD
git add submodules/crowd.dev
pnpm install --lockfile-only
```

Rebuilding an insights commit links the same CDP code. The script also checks that the pin is an
ancestor of `linuxfoundation/crowd.dev` `main`, because GitHub serves commits from forks through the
upstream URL; a pin to a fork or an unmerged branch fails the build.

## 2. CDP Postgres

Insights connects directly to CDP's Postgres, as a second database alongside its own. There is
no API between them, and the access is not read-only. Three components hold that connection,
each with its own configuration:

| Component                  | Configuration                                                                                                  | Access         |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------- |
| Nuxt server                | `cmDb*` keys in `frontend/setup/runtime-config.ts`, gated by `NUXT_CM_DB_ENABLED`, on by default in production | Read and write |
| Public API                 | `API_CM_DB_*` in `api/src/clients/postgres.ts`                                                                 | Read only      |
| `package_downloads_worker` | `CM_DB_*` in `workers/temporal/base/src/worker.ts`, enabled by `cm.enabled: true`                              | Read only      |

The other two Temporal workers set `cm.enabled: false`.

### Tables and their readers

| Table                         | Nuxt server | Public API | Worker |
| ----------------------------- | ----------- | ---------- | ------ |
| `collections`                 | yes         | yes        |        |
| `collectionsInsightsProjects` | yes         | yes        |        |
| `collectionsRepositories`     | yes         | yes        |        |
| `collectionLikes`             | yes         | yes        |        |
| `insightsProjects`            | yes         | yes        |        |
| `insightsSsoUsers`            | yes         | yes        |        |
| `repositories`                | yes         | yes        | yes    |

Where the queries live:

- **Nuxt server**: the repositories in `frontend/server/repo/` built on `cmDbPool`
  (`communityCollection`, `collectionLike`, `insightsProjects`, `insightsSsoUser`), plus routes
  that query `cmDbPool` directly: `server/api/repository/collections.get.ts`,
  `server/api/project/collections.get.ts` and `server/api/collection/like/counts.get.ts`.
- **Public API**: `api/src/lib/collections-db.ts`.
- **Worker**: `package_downloads_worker/src/repo/index.ts`, which selects `"insightsProjectId"`
  and `url` from `repositories` filtered on `"deletedAt" is null`. Those three column names are
  part of the contract.

To find every caller before a schema change, search for `cmDbPool` under `frontend/server`,
`queryCm` and `getCmPool` under `api/src`, and `cmDbStore` under `workers/`.

### Tables insights writes

Only the Nuxt server writes.

| Table                         | Statements         |
| ----------------------------- | ------------------ |
| `collections`                 | `INSERT`, `UPDATE` |
| `collectionsInsightsProjects` | `INSERT`, `UPDATE` |
| `collectionsRepositories`     | `INSERT`, `UPDATE` |
| `collectionLikes`             | `INSERT`, `UPDATE` |
| `insightsSsoUsers`            | `INSERT`, `UPSERT` |

Community collections, collection likes and SSO user records are created by Insights and stored
in CDP's database. A CDP migration that renames or drops any of these tables or their columns
breaks Insights at runtime, and Insights has no migration of its own that would reveal it:
`database/migrations/` only covers the Insights database.

Insights' own Postgres is separate, and its configuration uses two prefixes for the same
database. The Nuxt server reaches it through `getInsightsDbPool()`, which reads the
`insightsDb*` runtime config keys, set in deployment through `NUXT_INSIGHTS_DB_*`. The workers
read `INSIGHTS_DB_*` directly. Pointing the database somewhere new means changing both. `chat`, events and security-audit data live there.

## 3. Tinybird

Both products read the same Tinybird workspace. Insights has four clients, using three tokens:

| Client                 | Configuration                                                                                                                                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Nuxt server            | `NUXT_TINYBIRD_BASE_URL`, `NUXT_TINYBIRD_TOKEN`                                                                                                                                                        |
| `search_volume_worker` | the same `NUXT_TINYBIRD_*` names, read in `src/search-volume/tinybird.ts`; the base URL falls back to `https://api.us-west-2.aws.tinybird.co` when unset                                               |
| Public API             | `API_TB_HOST`, `API_TB_TOKEN`, in `api/src/clients/tinybird.ts`                                                                                                                                        |
| Chat (`DataCopilot`)   | its own token, `NUXT_INSIGHTS_DATA_COPILOT_TINYBIRD_TOKEN`, with `NUXT_TINYBIRD_BASE_URL`; read in `frontend/lib/chat/data-copilot.ts` and `instructions.ts`, started from `server/api/chat/stream.ts` |

Moving or rotating the Tinybird connection means updating every row above, including the chat's
separate token, which is easy to miss because it shares the base URL with the Nuxt server. The
chat token also reaches the workspace through Tinybird's MCP server (`mcp.tinybird.co`), so its
scope bounds what the chat model can query. `NUXT_TINYBIRD_BASE_URL` is not handled the same way everywhere, so set it explicitly. The worker,
and the chat's pipe calls and bucket lookup, fall back to `https://api.us-west-2.aws.tinybird.co`
when it is unset and silently use that host. The chat's text-to-SQL path
(`executeTextToSqlInstructions()`) and its MCP connection use the variable as is: left unset, they build `undefined/v0/sql` and an MCP
URL with `host=undefined`, and fail.

Roughly thirty pipe endpoints under `/v0/pipes/` are referenced from `api/` and `libs/`, and
`search_volume_worker` adds `projects_list`. The ones from `api/` and `libs/` include
`activities_count`, `active_contributors`, `contributors_leaderboard`, `contributor_retention`, `organizations_geo_distribution`, `collection_insights_aggregate`,
`categories_oss_index`, `package_metrics` and `median_time_to_review`.

A pipe is a contract: renaming one, changing its parameters, or changing the shape of its result
breaks the Insights endpoint or worker that calls it. The datasources behind these pipes are fed from CDP
activity data, so a change to what CDP emits changes what Insights reports, without any code
change on this side.

### Insights writes to `mentions`

The Nuxt route `frontend/server/api/community/[slug].post.ts` appends rows to the `mentions`
datasource through the client's `ingest()`, which posts to `/v0/events` with
`NUXT_TINYBIRD_TOKEN`.

That datasource is defined in CDP, in `services/libs/tinybird/datasources/mentions.datasource`,
and CDP's Octolens connector writes to it as well. Insights is a second producer into a schema
it does not own. The route builds each record from a hand-maintained list of fields so that
extra columns are not sent to quarantine; that list is an unversioned copy of CDP's schema.

So a CDP change that renames, removes or retypes a `mentions` column breaks community-mention
ingestion from Insights, independently of any pipe. Rows that no longer match go to Tinybird
quarantine rather than failing the request, so the break is silent. The token also has to keep
append rights on `mentions`: swapping `NUXT_TINYBIRD_TOKEN` for a read-only token stops
ingestion while every read keeps working.

## 4. Temporal

### Insights starts CDP workflows

The Nuxt server starts two workflows that run on CDP workers, defined in
`frontend/server/utils/temporal.ts`:

| Workflow                             | Task queue                | Arguments                                   | CDP worker                       | Started from                               |
| ------------------------------------ | ------------------------- | ------------------------------------------- | -------------------------------- | ------------------------------------------ |
| `upsertOSPSBaselineSecurityInsights` | `security-best-practices` | `IUpsertOSPSBaselineSecurityInsightsParams` | `security_best_practices_worker` | `server/api/security/update.post.ts`       |
| `processProjectDocsReadiness`        | `docs-readiness`          | `IProcessProjectDocsReadinessParams`        | `docs_readiness_worker`          | `server/api/docs-readiness/update.post.ts` |

The workflow names, task queues and argument shapes are a contract: Insights declares its own
copies of them, so a rename or a signature change on the CDP side compiles cleanly here and fails
only when a user triggers the route. The Nuxt client must also reach the namespace in which those
CDP workers poll. How the security assessment runs end to end is in
[`flow-security-assessment.md`](flow-security-assessment.md).

### Payload codec

Payloads are encrypted, and the two sides must agree on the format. Insights workers use
`getDataConverter` from `@crowd/temporal`, so they share CDP's codec code. The Nuxt server does
not: `frontend/server/utils/temporal.ts` contains its own `EncryptionCodec` implementation, which
must stay wire-compatible with CDP's, including the `encryption-key-id` metadata key and the
encryption keys themselves. A change to CDP's codec will not show up as a diff on this side.

Neither side sends plaintext payloads outside local development. The workers refuse to start
without `INSIGHTS_TEMPORAL_ENCRYPTION_KEY_ID` and `INSIGHTS_TEMPORAL_ENCRYPTION_KEY`. The Nuxt
server refuses to create a Temporal client without `NUXT_TEMPORAL_ENCRYPTION_KEY`, or when a key
is not a valid AES-GCM key, so the endpoints that start workflows return 500 and start nothing.
`nuxt dev` is the exception: it sends plaintext unless a key is set. The key id defaults to
`local`, so set `NUXT_TEMPORAL_ENCRYPTION_KEY_ID` to the id the workers use.

Both codecs encrypt with the current key and also decrypt with previous keys, given as a JSON object
of key id to key: `NUXT_TEMPORAL_ENCRYPTION_KEYS_PREVIOUS` on the Nuxt server and
`INSIGHTS_TEMPORAL_ENCRYPTION_KEYS_PREVIOUS` on the workers, which copy it to
`CROWD_TEMPORAL_ENCRYPTION_KEYS_PREVIOUS`. During a key rotation the Nuxt server, the Insights
workers and CDP's workers must hold the same current key and the same previous keys. The workers
read previous keys only once the `crowd.dev` submodule pin includes linuxfoundation/crowd.dev#5430.

### Connection settings

Insights workers connect to one Temporal namespace, configured with `INSIGHTS_TEMPORAL_*`. The
`CROWD_TEMPORAL_*` variables also present in the worker environment are not a second connection:
`setBackwardCompatibleEnvVars()` in `workers/temporal/base/src/worker.ts` overwrites each of them
with the matching `INSIGHTS_TEMPORAL_*` value, because the `@crowd/*` libraries read the `CROWD_`
names.

## What counts as a breaking change for insights

On the CDP side:

- Any change to the symbols listed in section 1, including type signatures, or an incompatible
  change inside a package those symbols load at runtime.
- Renaming or dropping any table or column listed in section 2, or adding a `NOT NULL` column
  without a default to a table insights inserts into. Check all three consumers.
- Renaming a Tinybird pipe, changing its parameters, or changing its result shape.
- Renaming, removing or retyping a column of the `mentions` datasource, or narrowing the token
  Insights uses so it can no longer append to it.
- Renaming either workflow in section 4, moving it to another task queue, changing its
  arguments, or changing the payload codec or its key handling.
- Removing or renaming anything in the sparse list in `init-submodules.sh`, which would make the
  insights install fail outright.

On the insights side:

- Adding an import from a `@crowd/*` package outside the sparse list, which requires editing
  `init-submodules.sh` first.
- Writing to a CDP table not already listed in section 2, or adding a new component that
  connects to CDP's Postgres.
- Starting a further CDP workflow.
- Writing to another CDP-defined Tinybird datasource, or adding fields to the `mentions` record
  that CDP's schema does not define.

## Who to tell

There is no automated signal in either direction today. A CDP change in any of the categories
above should be raised with the Insights team before it merges, and an insights change that
widens the surface should be raised with the CDP team.

Naming an owner on each side is still open.
