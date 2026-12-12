# Tenant session sign-in recovery

A live Safari session returned `403 UOA_SESSION_REQUIRED` from `/api/auth/refresh`.
Restoration treated it as an outage, retried the cookie, and reached `429` while
the tenant remained on “Opening your team…” and then its 30-second error page.

`createAuthSessionApi` now recognizes `403 UOA_SESSION_REQUIRED` and
`SSO_TEAM_REAUTH_REQUIRED` as an interactive sign-in requirement when reading
or renewing a session. An ordinary renewal resolves unauthenticated so the
existing session coordinator clears the stale bearer and the tenant shows its
Sign in doorway. Unknown refusals, network failures, rate limits and server
outages retain their existing behavior. Explicit team-switch errors still
retain their source session and typed error.

The browser journey uses a stale session on both the tenant and canonical
origin, completes a new organization-scoped sign-in in its own cookie slot,
and returns through one handoff to the original project board. API responses
and the identity provider are synthetic; the actual admin renders every screen.
The two cases cover an organization address and a team address, at 1280×900
and 390×844. No product copy or layout changes.

Before screenshots use the unchanged client implementation from `b42ecb2a2f`
(the same admin/client code as base `d2eedca7ec`) compiled in the test worktree.
After screenshots use the final implementation at `4cbc39d4b4`. The before journey cannot
reach sign-in, the provider, callback or board, so those recovered steps have
no reachable before equivalent in this failure state.

## Verification

- Maxis: client-core Turbo test, lint and typecheck passed. 130 tests, zero failures or skips.
- Maxis: translation lint passed all seven supported languages.
- Headless Edge on Maxis: all four base failure cases reproduced the repeated refusal and timeout.
- Headless Edge on Maxis: all four final recovery cases passed. Each required one refused renewal per origin, one fresh organization-scoped sign-in, one handoff, and a rendered board at the original tenant URL.
- The seven existing desktop handoff cases also passed with the final product change: switch, return, invalid, throttled, reauthorize, cancel and stale. The full 18-case suite was not rerun.
- Screenshots cover both failure states before the fix, then tenant entry, canonical sign-in, synthetic provider, callback and board after the fix, for both host types and viewport sizes.
- Windows WebKit did not complete this synthetic-origin harness because its cross-origin requests failed hostname/CORS checks; that run is not evidence of product behavior.
