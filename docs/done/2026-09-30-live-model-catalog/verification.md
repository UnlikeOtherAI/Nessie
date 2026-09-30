# Provider-authoritative personal model catalogues

All five personal connectors (Kimi, Codex, Grok, DeepSeek and Z.ai) use the
account-authenticated provider list. Static adapter catalogues and Kimi's
supplemented model IDs/version labels have been removed. Provider names,
descriptions and capacities pass through; absent names use the exact model ID.
Successful refresh replaces the list, including removals and empty lists.
Missing credential storage or failed discovery reports an error without guesses.
The existing five-minute metadata cache, authorization and run pins remain.

## Verification

- Runtime discovery evaluation: 12 passed, zero skipped, including changed alias
  names/descriptions/capacities, new dashed IDs, removed IDs and empty lists.
- Headless Chromium account/picker evaluation: five link doorways, renamed alias,
  added/removed models, successful refresh and failed refresh preserving the last
  displayed catalogue passed on phone and desktop. Both screenshots were inspected.
- `test:model-discovery` through Turbo against a migrated disposable PostgreSQL
  database: runtime 12, subscriptions 24, team-admin 37, worker 24 and API 7
  passed; 104 tests total, zero skipped. Worker build completed. This includes
  missing-credential admission refusal, live metadata-backed selection and the
  private/shared Designer catalogue.
- Package lint and type checks: 70 dependency-closure tasks passed for runtime,
  subscriptions, worker and API. Translation lint passed in all seven locales.
- Merge remains gated on all required GitHub checks; the PR's checks are the
  authoritative CI record.

Grok and DeepSeek browser sessions were inspected read-only: both were signed in.
Grok exposes web modes rather than connector IDs; DeepSeek exposes its chat UI.
Neither page proves Nessie's OAuth/API discovery or paid context entitlement.
No new credentials were created or copied, and no paid inference was performed.

![Phone account and exact-ID picker](phone.png)

![Desktop account and exact-ID picker](desktop.png)
