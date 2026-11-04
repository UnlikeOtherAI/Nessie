# Sign-in closure assessment

PR #1540 removes serial browser work from sign-in without increasing the
30-minute access-token lifetime. A sign-in exchange or team switch can return
the verified destination and its handoff proof together. The destination can
use the redeemed proof's team instead of asking for it again. A returning
browser can render its previous session while the server reconciles it.

## Observed benefits

- The direct callback and team-switch fixtures each make one document navigation
  to the tenant and zero calls to `/api/hosts/team`, `/api/hosts/address` and
  `/api/auth/tenant-handoff`. Both passed at 1280 and 390 pixels.
- Public host resolution and session restoration start together. The team lookup
  starts before the held `/me` response arrives. Previously these reads were serial.
- Cold-return fixtures render the shell while `/me` is held. Local Vite timings
  on the final capture run were 8,551 ms at 1280 pixels and 9,167 ms at 390 pixels,
  including development module loading alongside one bounded compiler.
  These are not production latency measurements or a measured
  before/after speedup. The base revision remains on its waiting card while the
  equivalent response is held.
- Expired-return fixtures render the shell while renewal is held. Renewal is
  the first authentication request; API-client reads and the event stream wait
  for the new bearer. Heartbeat and avatar fetches use separate transports and
  may still send the expired bearer before recovering from its refusal.
- The visible changes replace the blank initial render and several waiting
  presentations with `TeamOpeningCard`. The sign-in form appears while its return
  destination is validated. No extra product page or control is introduced.

## Identity and admission

The browser snapshot is permitted client-side caching on the person's computer.
It is not a second server identity store. UOA remains authoritative. The snapshot
binds to the API origin, account slot and bearer digest, omits per-read detected
country, and is excluded for imported sessions and site-agent frames. The digest
isolates saved sessions; it is not a signature or an authorization mechanism.

The server still admits each request. A refused `/me` withdraws the snapshot;
definitive refresh refusal ends the session. Logout, account replacement and
cross-tab credential changes retain their existing fences. Transient outages can
leave previously cached content visible while retrying; that is intentional local
display continuity and does not authorize a server operation.

Handoff proofs retain purpose separation, a 60-second expiry, exact destination
origin and account/session/family/revocation binding. A selected team from the proof
does not replace ordinary refresh admission or the destination's team-selection
checks. The change introduces no durable server-side profile or membership copy.

The team hint also signs `teamPath`, returned by refresh as `tenantTeamPath`:
an organisation-path prefix, its empty root, or null for a team-specific hostname.
The consumer requires a matching incoming path and keys its query from that
signed prefix. It does not depend on a router basename that may not exist yet.
A changed path or an unbound hint uses normal address resolution. This closes
both a wrong-address cache seed and the fast-redemption/bootstrap race while
preserving the direct handoff's request reduction.

## Verification on Minis, 4 November 2026

Maxis could not supply its new verification checkout promptly, so the bounded
local browser runs used Minis, one Vite server and headless Chromium at a time,
on ports 5514/5515. No native application was built or installed. The altered-path
browser assertions passed; its leftover Vite child required explicit teardown,
after which the runner exited successfully and the port was released.

- Turbo `test:startup-snapshot`: 43 passed, zero skips.
- Local-only Turbo `test:ui:startup-snapshot`: 9 passed, zero skips. Includes
  the sign-out fence, refusal withdrawal, expired renewal, imported-token
  exclusion, cross-tab bearer replacement and return-event renewal.
- Turbo `test:tenant-handoff`: API 63, admin 38 and team-admin 10 passed,
  zero skips. The API gate used local PostgreSQL with row-scoped fixtures.
- `test:e2e:tenant-handoff`: first-paint, direct-handoff, delayed host resolution
  changed destination path and switch-handoff at both widths, 10 passed.
- `test:e2e:startup-snapshot`: cold-return, expired and expired-return at both
  widths, 6 passed.
- Translation and navigation-surface lints passed.

The two snapshot Turbo tasks now declare their prerequisite builds. Their
previous package scripts were not registered in Turbo. The fenced-startup
assertion now uses the translated single-provider button label. UI tasks remain
local only. `DATABASE_URL` was exported for the focused admin commands; these
cases are client fixtures and do not claim local PostgreSQL coverage.

The focused API gate verifies signed-path redemption, slot/family/session
binding, revocation, expiry and canonical membership against local PostgreSQL.
The existing shared database was not reset or migrated. Its prerequisite builds
ran serially with 5 GiB compiler heaps. The original PR also records broader
auth-refresh, JWT and selected-team admission gates; those were not repeated
locally. Real UOA sign-in and production latency were not measured. Native applications, unrelated browser suites and the previously
reported unrelated failures were not reverified.

## Rendered evidence

Screenshots live in `docs/evidence/signin-1540/{before,after}` and are embedded
side by side in PR #1540. Before is the actual merge base
`da2da7e4a4ef6cb6819f5d0b908d1c9832910818`. After was recaptured from product source
`2b6361157854461d295e64c5b2a547d7011b023f`, including the signed path-hint fix.
Subsequent changes affect regression fixtures, documentation and evidence only.
Each pair uses the same synthetic account, route/state, default light
theme and viewport: 1280×900 or 390×844, en-GB.

Only these seven visibly changed states are included, each at both widths:
initial document paint; sign-in with return validation pending; generic callback
without a stored return; shell waiting for `/me`; shared-host address lookup;
cold return with `/me` held; expired return with renewal held. Destination content
after reconciliation and the already-shared team-specific callback/switch card
are unchanged and are omitted.

The existing HTTP-boundary fixtures drive the actual admin. Base captures use
the equivalent held request, allowing the old callback route and waiting shell
instead of requiring the new behavior. The expired base fixture refuses its
expired bearer before holding renewal. The initial-paint fixture serves the
entry stylesheet without running the application module on both revisions.
