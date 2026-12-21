---
type: design
slug: design-insights-mcp-integration
name: Insights Public API in the LFX MCP
repo: insights
owner: Insights team
depends_on: [sys-insights]
used_by: []
sources:
  - workers/api-gateway/
  - api/src/auth.ts
  - api/src/tier.ts
  - api/src/rate-limit.ts
  - api/src/lib/errors.ts
---

# Insights Public API in the LFX MCP

> **Built, not yet in production.** This describes the design accepted in
> [ADR-0027](../../api/docs/arch/adr/0027-mcp-calls-insights-api-with-token-exchange.md) (authentication)
> and [ADR-0028](../../api/docs/arch/adr/0028-insights-data-in-the-lfx-mcp.md) (which source answers what).
> The request path is built end to end: the Worker with its PAT and JWT paths, the tunnel, the Auth0 exchange
> and the MCP tools (linuxfoundation/lfx-mcp#240 to #244). Where the rollout stands is under
> [Rollout](#rollout).

The LFX MCP server (`mcp.lfx.dev`) exposes the Insights Public API as MCP tools. An MCP user's Insights
calls are identified, tiered and rate-limited exactly as if the same user called the API with a PAT.

## Components

```mermaid
flowchart LR
    client["MCP client<br/>(Claude, Cursor, ...)"]
    pat["Script / CI<br/>(lfi_ PAT)"]
    mcp["LFX MCP<br/>mcp.lfx.dev"]
    auth0["Auth0 (LFID)<br/>token exchange"]
    lens["LFX Lens / semantic layer<br/>(Snowflake)"]

    subgraph cf["Cloudflare: Linux Foundation - LFIT Managed account"]
        worker["Worker<br/>insights-api-gateway"]
        vpc["Workers VPC service"]
    end

    tiers["LFX member-tiers"]

    subgraph oke["OCI OKE cluster: insights namespace"]
        cfd["cloudflared<br/>(2 replicas)"]
        api["Insights API<br/>ClusterIP only, no Ingress"]
    end

    tb["Tinybird"]

    client -->|OAuth, Bearer MCP token| mcp
    mcp -->|RFC 8693 exchange| auth0
    mcp -->|staff, internal questions| lens
    mcp -->|Bearer Insights JWT| worker
    pat -->|Bearer lfi_| worker
    worker -->|tier lookup, cached 10 min| tiers
    worker --> vpc
    vpc -->|tunnel| cfd
    cfd -->|network policy admits only cloudflared| api
    api --> tb
```

- The API has no public origin. The only way in is the Worker, through a Workers VPC binding and a Cloudflare
  tunnel to the `cloudflared` pods. That is why the API can trust the `x-tier` and `x-org-id` headers the
  Worker sets.
- The `cloudflared` deployment, the API Service and the network policies are in crowd-kube
  (`lf-insights-production/k8s/`). The Worker is in `workers/api-gateway/`. The Cloudflare-side settings
  (tunnel, Workers VPC service, Worker domain, cache rules) are configured in the Cloudflare dashboard. Moving
  them into IaC is a follow-up (ADR-0027).

## Request path

```mermaid
sequenceDiagram
    participant U as MCP client
    participant M as LFX MCP
    participant A0 as Auth0 (LFID)
    participant W as Cloudflare Worker
    participant T as LFX member-tiers
    participant API as Insights API

    U->>A0: OAuth sign-in, audience mcp.lfx.dev
    A0-->>U: MCP access token
    U->>M: tools/call (Bearer MCP token)
    M->>M: verify MCP token (existing)
    alt no cached Insights token for this MCP token
        M->>A0: token exchange: subject_token = MCP token,<br/>MCP Custom Token Exchange profile, audience = Insights API
        A0-->>M: JWT, 3600 s (aud Insights, username claim, client_id = MCP)
        M->>M: cache until exp - 5 min
    end
    M->>W: GET /v1-alpha/... Bearer <Insights JWT>
    W->>W: not lfi_: verify JWT (iss, aud, RS256, exp),<br/>check client_id against allow-list, read username
    alt tier cache miss
        W->>T: member tiers for username
        T-->>W: orgs and tiers
    end
    W->>API: Bearer JWT, x-org-id, x-tier (client copies stripped)
    API->>API: verify JWT, tier, per-LFID rate limit
    API-->>M: 200 / 403 tier_forbidden / 429 + Retry-After
    M-->>U: tool result, or tool error with the reason
```

| Component    | Role                                                                                                                                                                                                                                                                                                                       |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LFX MCP      | Exchanges the user's MCP token for an Insights-audience token and caches it in memory. Never forwards the MCP token itself.                                                                                                                                                                                                |
| Auth0        | Issues the Insights-audience token through the MCP's Custom Token Exchange profile: 3600 s, with the username claim and `client_id` set to the `LFX MCP Server` client. It does not recheck the user's MCP access (ADR-0027).                                                                                              |
| Worker       | Two paths: `lfi_` PATs and Auth0 JWTs whose `client_id` is in `JWT_CLIENT_IDS` (the MCP). Both resolve the tier the same way and set `x-tier` / `x-org-id`. It verifies the JWT before any tier lookup, so unsigned input never drives a lookup or a tier decision.                                                        |
| Insights API | Unchanged. It verifies the JWT with Auth0's public keys, applies the tier (`403 tier_forbidden` on organization endpoints for basic) and the per-LFID limit for that tier (`RATE_LIMITS` in `api/src/rate-limit.ts`, currently 5 requests per second for basic and 100 for premium, also returned in `X-RateLimit-Limit`). |

A user's MCP traffic and PAT traffic share one rate-limit budget, because the limit is per LFID.

## Errors

The MCP returns errors as tool results (`IsError: true`) and never retries in a loop. Pods are stateless,
and a sleeping request ties one up for nothing.

| Insights response         | Tool error                                                                      |
| ------------------------- | ------------------------------------------------------------------------------- |
| `401`                     | Unauthorized. Logged; no retry.                                                 |
| `403 tier_forbidden`      | This data needs an LFX membership (premium tier), with a link to the tier docs. |
| `404 not_found`           | Not found, with the API's message and candidates for an unknown project slug.   |
| `429 rate_limit_exceeded` | The limit was hit. Wait `Retry-After` seconds and avoid parallel calls.         |
| `5xx`                     | Insights is temporarily unavailable.                                            |

## Who sees the tools

The MCP lists the Insights tools only when all of these hold:

- The caller is a signed-in person. M2M tokens and static API keys carry no user, so they never get the tools.
  If a real need appears, the caller uses its own `lfi_` PAT against the API directly.
- The deployment sets `insights_api_url` (and, in HTTP mode, `insights_api_audience` for the exchange), and
  its `tools` list (`LFXMCP_TOOLS`) includes the tool. Both tools are in lfx-mcp's default list, but a
  deployment that sets its own list must name them.
- The connection selects the `insights-tools` suite: `https://mcp.lfx.dev/mcp?suites=insights-tools`, or the
  `X-LFX-MCP-Suites: insights-tools` header for clients that can't change the URL.

The suite only hides the tools while they are on trial. It is not access control: anyone signed in can select
it, and the API still applies their tier and rate limit. When the tools move to the normal list, they leave the
suite.

Stdio mode has no signed-in user. For local development only, a stdio server given the developer's own `lfi_`
PAT (`insights_token`) sends it to the API as is, with no exchange, and lists the tools when its own `suites`
setting selects `insights-tools`. The MCP refuses that setting in HTTP mode, so a shared server can never use
one person's PAT for every caller.

## Tools and data routing

The MCP exposes Insights through two tools: `explore_lfx_insights`, which finds projects, collections and
endpoints from the OpenAPI spec, and `query_lfx_insights`, which runs one endpoint. They call `/v1-alpha`
until `/v1` ships.

Each question has one source, chosen by what it is about; the MCP never falls back from one to the other.

| Question                                                                                                                                                                        | Answered by          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| Activity on LF projects and foundations, the LF hierarchy, memberships, Salesforce, CRM accounts, events, training, meetings, marketing, a foundation's average health          | Snowflake (LFX Lens) |
| Collections, one project's health score, badges, security, packages, development metrics, contributor retention, the OSS Index, projects outside the LF, Insights asked by name | Insights             |
| Users who aren't LF staff                                                                                                                                                       | Insights only        |

Where both serve the same data, Tinybird and dbt apply the same business rules
([ADR-0028](../../api/docs/arch/adr/0028-insights-data-in-the-lfx-mcp.md)).

The MCP matches projects by their Insights slug only. It does no lookup by name, `sourceId` or LFX project id.
When the API answers an unknown slug, the tool returns the candidate slugs the API suggests and lets the caller
pick one; it never retries with a candidate on its own.

The API adds:

- `404` with candidate matches for unknown slugs on `GET /v1-alpha/projects/{slug}` (shipped)
- `GET /v1-alpha/projects` (shipped), which lists projects with their LFX identifier as `sourceId` and filters
  on `?sourceId=<id>`. The MCP's project matching doesn't use it.
- an `applied` block on widget responses, so answers state their scope, window and filters (planned)
- later, a daily health snapshot

## Ownership

| Area                                                                                 | Owner                            |
| ------------------------------------------------------------------------------------ | -------------------------------- |
| Worker JWT path and allow-list, API changes, Insights docs, Tinybird-side rule fixes | Insights team                    |
| Token exchange, Insights tools, error mapping, routing guidance, rollout in the MCP  | LFX MCP team                     |
| Auth0 exchange profile and claims for the Insights audience                          | SSO and Insights team            |
| Shared business rules between Tinybird and Snowflake                                 | Insights team and data lake team |

## Rollout

**Current state (2026-12-16):** waiting on the lfx-mcp v0.25.0 release and its promotion to production
(lfx-cdp-insights-ops#1443).

1. **Auth0** (shipped): the MCP's exchange profile issues Insights-audience tokens with the username claim,
   3600 s (linuxfoundation/auth0-terraform#447, applied to the production tenant on 2026-12-14). Dev and staging
   have no Insights API, so the real exchange first runs in production.
2. **Worker** (shipped): the JWT path, on in production: the `LFX MCP Server` client id is in the production
   Worker's `JWT_CLIENT_IDS`.
3. **MCP** (merged): the Insights tools in the `insights-tools` suite, the token exchange, the error mapping
   above, slug candidates, contract tests and the local PAT (linuxfoundation/lfx-mcp#240 to #244).
4. **Data rules**: the rules ADR-0028 lists as required before launch match in Tinybird and Snowflake, and a
   parity audit confirms it.
5. **Release and production** (lfx-cdp-insights-ops#1443): release lfx-mcp v0.25.0, promote it to production
   with `insights_api_url` and `insights_api_audience`, and add `query_lfx_insights` and `explore_lfx_insights`
   to production's explicit `tools` list (`LFXMCP_TOOLS`). Production sets that list, so a tool missing from it
   is never registered, suite or not.
6. **Suite trial**: people who select the `insights-tools` suite use the tools in production.
7. **Normal list** (lfx-cdp-insights-ops#1187): the tools leave the suite and are listed for every signed-in
   person.
8. **Docs**: the Insights API docs (MCP access shares the per-user limit) and lfx-mcp's
   `docs/community-access.md` (community accounts can now reach Insights data). The MCP README's Insights
   section has shipped.
