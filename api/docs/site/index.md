---
title: Quickstart
---

# LFX Insights API

The LFX Insights API gives customers programmatic access to the health, activity, and
security metrics that power [LFX Insights](https://insights.linuxfoundation.org). It is a
standalone service, versioned and rate limited independently from the Insights web app.

This page walks through the three things every integration needs: getting a credential,
making a first request, and handling the responses the API sends back.

## 1. Get a Personal Access Token

Every request must carry a credential. Credentials are Personal Access Tokens (PATs) that
you create yourself in [LFX Self-Serve Developer Settings](https://app.lfx.dev/settings),
scoped to the Insights audience.
Insights-audience PATs are always prefixed `lfi_`, so you can tell them apart from tokens
issued for other LFX products at a glance.

The PAT is shown once at creation time. Store it the way you would any other long-lived
secret (a secrets manager, CI secret store, or local `.env` file that is not committed).
You send the PAT itself on every call.

## 2. Make your first request {#make-your-first-request}

All endpoints are currently served under `/v1-alpha`; none have been promoted to `/v1`
yet (see [Endpoint lifecycle](/lifecycle)). Send the PAT as a bearer token on the
`Authorization` header of any request. This one fetches the `korg` project:

```bash
curl https://api.insights.linuxfoundation.org/v1-alpha/projects/korg \
  -H "Authorization: Bearer lfi_your_token_here"
```

A successful response is plain JSON with camelCase field names (see
[Errors](/errors) for more on our JSON conventions). A failed request returns a
non-2xx status code and a JSON error body, described below.

Every response from an endpoint, success or failure, also carries
`Cache-Control: private, max-age=0`, except the `308` for an organization's earlier slug,
which carries `private, max-age=86400` (see [Errors](/errors#moved-organizations)). Two
responses never reach an endpoint and come without it: a `401` the gateway sends when the PAT is missing or invalid, and a `404`
for a path that matches no endpoint. The header tells shared caches and proxies not to store the response on your behalf; your own
client may still cache it privately but must revalidate before reusing it. Treat the data
as near real-time rather than guaranteed instantaneous. See [Pagination](/pagination) for
how this interacts with list endpoints.

## 3. Understand the error body

Error responses share one flat shape, regardless of which endpoint produced it:

```json
{
  "statusCode": 404,
  "code": "not_found",
  "error": "Not Found",
  "message": "Project not found"
}
```

See [Errors](/errors) for what each field means, our JSON/date conventions, and the full
list of error codes you may encounter.

## 4. Watch your rate limit {#watch-your-rate-limit}

You can make a set number of requests per second, shared across all of your PATs and the
calls the LFX MCP server makes on your behalf (its `query_lfx_insights` and
`explore_lfx_insights` tools). Your
tier sets that number, and the `X-RateLimit-Limit` header reports it. Once you hit that
limit, the API responds with
`429 Too Many Requests` and a `Retry-After` header
telling you how long to wait before trying again. Rate-limit accounting is returned on
every response via `X-RateLimit-*` headers so you can back off before you ever see a 429.
Because the limit is shared, a 429 can come from your other usage: heavy LFX MCP use can
rate-limit your scripts, and the other way round.

If you are building a batch job or pipeline, prefer iterating with the cursor-based
pagination described in [Pagination](/pagination) rather than polling in a tight loop, and
add your own client-side backoff on `429` responses.

## Where to go next

- [Authentication](/authentication): full detail on the `lfi_` PAT scheme.
- [Pagination](/pagination): cursor-based pagination for list endpoints.
- [Errors](/errors): the full error code reference, plus our JSON and date conventions.
- [Changelog](/changelog): what changed, release by release.
