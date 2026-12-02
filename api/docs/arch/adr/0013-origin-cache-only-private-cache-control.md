# Responses are cached at the origin (Redis) only; `Cache-Control: private, max-age=0`

All responses carry `Cache-Control: private, max-age=0`. The origin stores a Redis cache keyed by request params, mirroring the two-tier TTL model already in use by the Insights Nuxt API (`frontend/setup/caching.ts`):

- **Long cache (86 400s / 24h):** stable, infrequently-changing data (project lists, leaderboards, search indexes, category lists, report aggregates).
- **Short cache (3 600s / 1h):** time-series analytics endpoints where data updates throughout the day.

Clients and intermediary proxies/CDNs do not cache responses (`Cache-Control: private, max-age=0`). We chose origin-only caching over public HTTP caching because: (1) some endpoints are user-scoped (Collections) where a shared CDN cache would be a security error; (2) origin Redis gives us a single TTL knob tunable without a contract change. Public cache headers can be introduced later as a non-breaking improvement once per-endpoint analysis is done. Engineers must not add `public` or `s-maxage` headers without a deliberate review.

**Exception: a moved organization's `308`.** A request to an organization endpoint with an earlier slug of a renamed or merged organization answers `308` with `Cache-Control: private, max-age=86400`, so a client can keep following the redirect for a day instead of asking each time. It stays `private`, is never stored in the origin cache, and expires after a day because undoing a merge can take the redirect back. Keeping `max-age=0` was rejected: every request with an old slug would then cost an origin round trip and a profile lookup for an answer that rarely changes.

**User-scoped responses are not cached.** Private Collections are not stored in the response cache, and Collections routes run the [ADR-0007](./0007-collections-only-permission-check.md) permission check before any response-cache read.
