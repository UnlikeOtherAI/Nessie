# Personal AI-plan model discovery verification

Implemented in [PR #1045](https://github.com/UnlikeOtherAI/Nessie/pull/1045).
The account page owns model details and refresh; the Designer picker is the
in-context selection doorway. All five adapters discover account models through
one catalogue service; Kimi's documented omitted IDs carry explicit uncertainty.

## Verified locally on macOS

- Package lint and type checks: runtime, model-subscriptions, team-admin, worker,
  API and admin, including their dependency closure.
- Ordinary Turbo suites against a dedicated migrated disposable PostgreSQL
  database on Minis: runtime 683, subscriptions 31, team-admin 727, admin 2,973
  tests passed, with zero skipped. These ran before the final metadata-only
  diagnostic hardening; that change was checked separately below.
- `test:model-discovery` through Turbo: runtime, subscriptions, team-admin, worker
  and API all passed. Final metadata hardening was rechecked with runtime 12 and
  subscriptions 13 tests; team-admin 37, worker 24 and API 7 passed. Database-backed
  API cases checked shared discovery, exact account selection, model restriction
  and ownership. Worker cases checked confirmed/unknown capacity, resumed pins,
  stale generations at admission and every inference stage, model-only failure
  handling and the model-refresh notice. Expanded worker evaluation also covers
  the assistant account report and the private/shared Designer catalogue against
  PostgreSQL, including one account with four model choices. The worker was rebuilt.
- Headless Chromium through the existing admin evaluation: all five provider
  doorways, four Kimi selections, provider-confirmed 1M refresh, transient refresh
  failure preserving the catalogue, and phone/desktop rendering passed.
- Translation, architecture-layer, test-glob, migration integrity and durable
  local-state checks passed.

The browser and wire metadata are fixtures. No production API key, OAuth grant,
paid inference or real 1M account entitlement was exercised. The local database
was disposable, outside the checkout, accessed through an SSH tunnel.

![Phone model details and refresh failure](phone.png)

![Desktop model details and selection](desktop.png)
