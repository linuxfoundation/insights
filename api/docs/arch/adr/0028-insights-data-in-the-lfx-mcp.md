# ADR-0028: In the LFX MCP, each question has one source and Insights shares business rules with the warehouse

**Date**: 2026-11-12
**Status**: accepted
**Amended**: 2026-12-17 (routing by topic, no fallback)
**Deciders**: Insights team, LFX MCP (Pepe Reyero), data lake team (Shane Kalepp)

## Context

The LFX MCP's data tools read the LFX warehouse (Snowflake, built by lf-dbt) through the semantic layer. [ADR-0027](./0027-mcp-calls-insights-api-with-token-exchange.md) adds Insights tools. A parity review of the two sources (lfx-cdp-insights-ops#1010) found many mismatches for the same questions. Most were bugs, and those have been fixed. The rest come from Tinybird and dbt applying different filtering, deduplication and business rules to the same CDP data. The MCP team proposed one source per reader: grow the Insights API until it can replace the warehouse tools (managed foundation collections, CRM accounts, organization filters), or give non-staff users Insights only and swap staff over later.

The first version of this decision had Snowflake answer first and Insights act as the fallback. Reviewing the routing in the MCP (linuxfoundation/lfx-mcp#246) showed that a fallback sends one question to two rulebooks, and leaves topics that only one side covers, such as development metrics, to the model's guess. The routing below replaces it.

## Decision

Both sources stay in the MCP, each with its own role:

- **Each question has one source**, chosen by what it is about. The MCP never tries the other source when the first can't answer; it says what the first couldn't answer instead.
- **Snowflake** answers LF staff and internal questions, including what Insights doesn't model: activity on LF projects and foundations (contributors, contributions, organizations, maintainers, also by country or region), foundations and the LF project hierarchy, memberships, Salesforce and CRM accounts, events, training, meetings, marketing, the average health of a foundation's projects, and figures for LF reports.
- **Insights** answers collections, one project's health score and its breakdown, badges, security, packages, development metrics (pull requests, issues, review and merge times, active days), contributor retention, the OSS Index, projects outside the LF, and anything asked of Insights by name. For a foundation it reads the foundation's curated collection: the project with the foundation's slug holds only the foundation's own repositories. Users who aren't LF staff see Insights only.
- The Insights API doesn't take on warehouse concepts. Concepts that differ on purpose (collections vs foundations, CDP organizations vs Salesforce accounts) stay different. An answer names its source and window, and explains a difference between the sources only when asked, as a difference in concept.

Where both serve the same data, the business rules are defined once and applied on both sides. This is a joint effort between the Insights team and the data lake team, tracked in a shared comparison of the two rulebooks. Three rules were decided:

1. Disabling a repository in Insights also hides it in Snowflake.
2. Every project counts, whatever its status. Active, Formation and Archived become a filter in the semantic layer. The change is limited to `gold_fact_crowd_dev_activities`, so the LFX One and PCC dashboards are unaffected.
3. Hard deletes in CDP Postgres reach Snowflake.

These rules must match before the Insights tools are turned on in the MCP:

- Activity only counts under the project that owns its repository.
- Deleted repositories are excluded.
- Repositories disabled in Insights are excluded (rule 1).
- Team members and organization accounts are excluded, like bots.
- Every project counts, with status as a filter (rule 2).
- Activity follows a project when its mapping changes (for example a new PCC id), instead of keeping the old one until a full refresh.
- Software value is computed one way, if the gap is noticeable.

Week starts and default windows stay different on purpose: Insights weeks run Sunday to Saturday and the standard metrics' Monday to Sunday, and without dates the standard metrics end today while Insights leaves today out. Answers state the window they used.

After the data lake team's fixes, the Insights team runs a parity audit. How to catch new drift is decided after the audit.

The Insights API adds what the MCP needs to resolve projects and explain answers:

- `GET /projects` with LFX identifiers
- an `applied` block on widget responses (scope, window, filters)
- `404` with candidate matches for unknown slugs
- later, a daily health snapshot

## Alternatives Considered

### Alternative 1: Grow the Insights API to replace the warehouse tools

- **Pros**: One source per reader, so no contradictory answers.
- **Cons**: Brings the LF hierarchy, managed foundation collections, CRM accounts and organization filters into a product that doesn't use them. Three models to maintain: Snowflake, Insights, and Tinybird copies built for the MCP.
- **Why not**: Most mismatches were bugs or undefined rules, not missing features. Aligning the rules fixes those without moving warehouse concepts into Insights.

### Alternative 2: Insights for non-staff now, swap staff to Insights later

- **Pros**: Ships to non-staff users quickly.
- **Cons**: The later swap needs the same API growth as Alternative 1.
- **Why not**: Same objection. Non-staff still get Insights only under this decision, without a planned swap.

### Alternative 3: Keep both sources without aligning rules

- **Why not**: Staff would get different numbers for the same question from one assistant.

### Alternative 4: Snowflake first, Insights as the fallback

- **Pros**: One rule for the model to follow; Insights covers whatever Snowflake can't.
- **Cons**: One question can end up answered from two rulebooks, and topics that only Insights covers go wherever the model guesses.
- **Why not**: This was the first version of this decision. Routing by topic gives each question one source before the first call.

## Consequences

### Positive

- Each product keeps its own concepts, and shared data follows one definition.
- Fixing the shared rules also corrects every other warehouse consumer.

### Negative

- Launch depends on dbt changes owned by another team.
- Rules can drift again when either side changes. A safeguard is still to be agreed after the audit.

### Ownership

- **Insights team**: the Insights API changes above, the Tinybird-side fixes, and the parity audit.
- **Data lake team**: the dbt changes, tracked as DL tickets.
- **LFX MCP (Pepe Reyero)**: routing between the two sources in the tool descriptions and guidance.
