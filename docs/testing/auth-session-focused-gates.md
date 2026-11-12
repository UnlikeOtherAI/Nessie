# Auth, session and tenancy focused gates

Part of [the focused verification catalogue](focused-gates.md). Run only the gates for changed components.

App-owned person display uses `test:enterprise-sso` on `@nessie/team-admin`;
see [live person display](../standards/uoa-live-person-display.md). It checks
exact-team hydration and cache isolation without copying UOA profile data.

Enterprise SSO status, UOA management handoff and bounded organisation intent
plumbing use `test:enterprise-sso` through Turbo on admin/client-core with
`DATABASE_URL` exported. The local-only headless
`@nessie/admin test:e2e:enterprise-sso` journey covers owner/admin boundaries,
outages and 390px/1280px entry flows; see [the UI contract](enterprise-sso-ui.md).

Provider authority and principal resolution use `test:auth-provider-authority`
through Turbo on `@nessie/api` with an exported migrated `DATABASE_URL`, plus
`test` on `@nessie/config`. The gate covers UOA subject isolation, unbound
principal behavior, team and role continuity, and PostgreSQL refusal before
profile or membership writes; see [authentication](../deployment-modes-and-auth-spec/authentication.md).

Menu loading, request-scoped UOA read reuse, sidebar conversation summaries,
safe Documents list projections and paginated saved reads use `test:menu-loading`
through Turbo with `DATABASE_URL` exported. Run only the packages changed by the
tranche. Rendering checks use local-only `test:ui:menu-loading`; browser journeys
remain local and headless. The checklist and exact evidence are in
[the menu-loading plan](../plans/2026-10-16-menu-loading.md).
The Documents tranche's admin prewarm, Finder navigation/source contracts and displayed-space/deep-link regressions
use `test:documents-menu-loading` and local-only
`test:ui:documents-menu-loading`, filtered to `@nessie/admin`.
Session JWT compatibility, strict HS256 headers/claims, imported-key reuse,
expired-token exact-session logout, live revocation, UOA admission and Gmail
RS256 push verification use `test:jwt-auth` through Turbo on `@nessie/api` with
a migrated `DATABASE_URL`; see [session tokens](../deployment-modes-and-auth-spec/session-tokens.md).

One-off UOA debug login, original-proof admission and profile hydration, capped
grant expiry, mixed legacy/current account and landing listings, recipient
session ownership, and family logout follow
[debug login](../standards/debug-login.md). Run focused server checks through
`DATABASE_URL=… pnpm exec turbo run test:debug-login --filter=@nessie/api`.

UOA cold-start renewal, response recovery and refresh-family races use
`DATABASE_URL=… pnpm exec turbo run test:auth-refresh --filter=@nessie/api`;
see [authentication](../deployment-modes-and-auth-spec/authentication.md#refresh-tokens-rotating-server-tracked).

For delayed admitted rotations, also run `test:refresh-original` on
`@nessie/api`; the controlled-clock database cases are described in
[renewal recovery](uoa-session-refresh-recovery.md). `test:debug-login` includes
ordinary issue → redeem and Renew with default and organisation-scoped
configurations, tampered envelopes, expiry and source revocation.

`test:selected-team-admission` on `@nessie/api` includes the HTTP
`auth-switch-context-route.test.ts` gate: the production route and session mint
use the app-owned original-proof resolver, preserve the UOA session id and
cookie, refuse denied/revoked proof, recover after unavailable UOA, and retain
local membership behavior. Only unrelated agent bootstrap is stubbed.

`test:enterprise-sso` on `@nessie/runtime` includes
`uoa-revocation-transient-postgres.test.ts`. Real signed assurance requests
receive 408, 429, named and redacted configuration failures. A prior denial in
the same batch must not change proof, browser-session or refresh credentials,
nor advance a receipt/feed cursor. Recovery retries the same
batch and commits only definitive denials. Export a migrated `DATABASE_URL`,
`TZ=UTC` and the hosted test encryption ring for these gates.

Mapped IPv4 normalization and per-client buckets are covered by API
`auth-rate-limit.test.ts` and `auth-rate-limit-routes.test.ts` in `test:context-integration`.
The latter starts a loopback HTTP listener with a trusted-proxy fixture and
checks dotted, hexadecimal and native IPv4 representations.

The manual checks remain: overlapping browser renewals with delayed upstream
responses; Session debug Create/Copy/Renew and signed-out import on another
browser; `/api/auth/switch-context` through its supported HTTP interface; and
sign-in during simulated UOA failure/recovery. Computer-specific changes and
verification are excluded from this sanitation.
The Session debug account-menu/settings doorways and signed-out import button,
Create code, Copy to clipboard, Renew, Sign in, Cancel and Close are clickable.
No new keyboard-only control is introduced. Native build scope follows actual
native dependency inputs, not this checklist.

The team switcher's shared public image version, selected/inactive/loading-card consistency and explicit upload relay use `test:custom-themes` on `@nessie/admin` through Turbo and the local headless `test:e2e:team-avatar-switcher` journey; see [browser suites](browser-suites.md) and the team avatar row in [functionality](../functionality.md).

Session renewal refusal classification is covered by the `@nessie/client-core` Turbo `test` gate, with `DATABASE_URL` exported; the local tenant-handoff journey covers the renewal cases in headless Chromium.

Browser team-entry handoffs preserve the selected named-cookie sign-in across origins; the focused `test:tenant-handoff` Turbo gate and local headless `test:e2e:tenant-handoff` journey follow [tenant handoffs](tenant-session-handoff.md). The `entry-stalled` and `entry-throttled` cases cover sign-in during the tenant wait, its timeout and subsequent direct reopening.

The tenant-handoff focused gate also covers homepage account selectors and
incoming restoration; `test:e2e:landing-entry` drives the actual homepage and
admin together, including empty/conflicting account storage, new tabs,
reauthorization and reload.

Organisation subdomains, team paths, homepage entry and foreground-tab recovery use
`test:tenant-paths` on API and admin through Turbo; the local browser journeys and
frontend hosting checks follow [tenant paths](tenant-paths.md).
The API gate includes the database-backed `uoa-request-read` regression: each
host GET retains independent original-proof admission, shares only its exact
request's directory answer, retires the scope at response completion, and
observes revocation on the next request. Export a migrated `DATABASE_URL` so
this coverage runs rather than skips.
