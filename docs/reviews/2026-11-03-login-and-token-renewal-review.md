# Sign-in and token renewal review (2026-11-03)

> Status: review with a fix plan. The code paths named here were read at
> `074fe7d438` (main). Timings quoted for production come from the
> 2026-11-03 page-load measurement (every authenticated request has a
> ~1.1 s floor; unauthenticated calls answer in ~40 ms; the entry bundle is
> 10.5 MB, 59 % of it the seven locale catalogues).

## What a person sees today

### Signing in with Google from a team address

Starting signed out at `https://acme.nessie.works/design/channels`:

| # | Screen | Origin | Code | Why it waits |
| --- | --- | --- | --- | --- |
| 1 | "Opening your team…" card, no icon | tenant | `TenantRouterBootstrap` → `TenantHostGate` | `GET /api/hosts/resolve` (public, fast) |
| 2 | Tenant-branded sign-in door | tenant | `TeamHostSignIn` | click sends the browser to the canonical origin |
| 3 | "Opening your team…" card, no icon | canonical `/login?return=…` | `TenantReturnHandoff` (`checkingReturn`) | a second `GET /api/hosts/resolve`, before the sign-in form is shown |
| 4 | Sign-in form | canonical | `LoginPage` | — |
| 5 | UOA hosted sign-in, Google, UOA team chooser | UOA / Google | external | — |
| 6 | `/login?code=…` → `/login/completing?code=…` | canonical | `LoginRoute` `<Navigate>` | an in-app redirect only to move the callback off the form |
| 7 | "Opening your team…" card, no icon | canonical `/login/completing` | `ExternalAuthCompletionPage` | `POST /api/auth/session` (UOA code exchange, billing confirm, team materialisation) |
| 8 | `/channels` with "Opening your team…" card **with** icon | canonical | `TenantReturnHandoff` (leaving) | `GET /api/hosts/team` (~1.1 s), sometimes `POST /api/auth/uoa/team`, then `POST /api/auth/tenant-handoff` (~1.1 s) |
| 9 | Blank, then "Opening your team…" card, no icon | tenant (full page load) | `TenantRouterBootstrap` | the whole 10.5 MB bundle again, then `GET /api/hosts/resolve` |
| 10 | "Opening your team…" curtain with org icon | tenant | `TeamSwitchCurtain` | `POST /api/auth/refresh {handoff}` (UOA renewal), then `GET /api/hosts/team` (~1.1 s) |
| 11 | App | tenant | — | ~30 reads, each with the 1.1 s admission floor |

That is five distinct waiting surfaces in four visual styles (`TeamOpeningCard`
with and without an icon, `TeamSwitchCurtain`, the `glass-panel` completion
card, and `AdminShellLayout`'s plain `admin-card` "Loading team…";
`HostedBrowserEntry` adds a sixth — a bare `<p>` with no card at all — when
somebody lands on `nessie.works/channels` signed in). Between 7 and 11 there
are six sequential authenticated requests before any content, three of them
only to learn facts the server already knew when it minted the session.

Signing in from the canonical `/login` without a `return` (the common case
from the homepage) skips 1–3 but still goes 6 → 7 → `/channels` →
`HostedBrowserEntry` ("Loading team…", bare text) → `GET /api/hosts/address`
→ `POST /api/auth/tenant-handoff` → 9 → 10 → 11.

### Coming back after a while

Every cold load of a tenant address, even with a perfectly valid access
token, holds the app behind the curtain until `GET /api/auth/me` answers,
*then* starts `GET /api/hosts/team` (`useTenantTeam` is enabled only once
`sessionState === 'authenticated'`), then mounts. Two serial ~1.1 s requests
minimum before the first content read starts.

After more than 30 minutes away (the access token TTL, `auth.tokenTtlSeconds`)
the sequence is `GET /api/auth/me` → 401 → withhold → `POST /api/auth/refresh`
(UOA renewal) → `GET /api/hosts/team` → mount: three serial round trips, the
first one known to be doomed before it is sent (`exp` is in the bearer).
`useAccessTokenRenewal` renews proactively only while the tab is visible, so
a backgrounded tab always comes back expired.

There is no cached session snapshot: `me` is never rendered from storage, so
the shell cannot paint until the server has re-admitted the bearer.

### The server floor

`createRequestAdmission` (`api/src/services/request-admission.ts`) runs, for
every selected-team request of a UOA organisation:

1. `prepareActorHumanAuthority(…, { fresh: true })` — the human admission
   already keeps a bounded decision (`recheckBy` = min(UOA's own recheck,
   assurance expiry, 60 s)); `fresh: true` discards it on every request, so
   each request pays `POST /org/assurance/validate` and `GET /org/me` again.
2. `authorizeUoaRequest` — a second `GET /org/me` for the organisation role
   and team roles, which the step-1 entitlements already carry (the code
   compares the two and 503s if they differ).
3. `buildMeResponse` — the team directory and the self profile, each another
   `GET /org/me` (shared with step 2 on GET/HEAD through the request read
   scope; on POST they are separate reads). `me` is built for **every**
   selected-team request although only three routes read it
   (`auth-me.ts`, two in `auth-core.ts`).

Three serial UOA round trips is the ~1.1 s floor. Local revocation checks
(`tokenVersion`, `isSessionRevokedById`, `hasActiveUserSession`) run before
all of this and are per request.

### Native shells

Desktop (Tauri, pinned to `https://app.nessie.works`) and the mobile WebView
use the same `AuthSessionProvider`, `ExternalAuthProvider` and callback hub;
their callback arrives as `nessie://auth/callback` through
`hub.handleNativeUrl` and never touches `/login/completing`. They do not
follow tenant addresses or handoffs, so they are spared 8–10 but pay the same
startup gating and the same server floor. Any change to the web completion
route must keep `ExternalAuthRouterBridge` → `registerNavigate` and the
native delivery (`__nessieExternalAuthCallback`, deep-link `getCurrent` /
`onOpenUrl`) intact.

## Root causes

1. **Admission re-asks UOA on every request** although the admission module
   was designed with a bounded recheck window. Everything the client does
   serially multiplies this floor.
2. **The client learns facts the server already knows, one request at a
   time.** The exchange response does not say where the team lives; the
   handoff proof does not say which team it was minted for; the switch
   response does not carry the address. Each is another admitted request.
3. **Startup is serial and never optimistic.** `/me` gates `hosts/team`,
   which gates mounting; a valid bearer with a known `me` still waits; an
   expired bearer still sends `/me` first.
4. **Six waiting surfaces grew up independently** instead of one component
   with one name and one icon rule (rule-zero check 4).
5. **The bundle is loaded twice per sign-in** (canonical, then tenant) and
   carries all seven locale catalogues on every load.

## Fix plan

Four tranches, built in parallel by separate agents in their own worktrees
and integrated here.

**Superseded on the same day (kept here for the record):** tranche A landed
on `main` from the page-load session as #1532 (reads reuse the UOA admission
until its `recheck_by`, no Me built in admission) and #1531
(`Server-Timing`); tranche E landed as #1533 (one locale per page, vendor
chunks, precompressed assets). Neither tranche's branch was merged. Writes
still pay a fresh admission; that is #1532's policy choice, not this
review's.

**Decision taken on 2026-11-04 (Ondrej, relayed):** the access-token TTL stays
at 30 minutes. Renewal must be invisible instead — proactive ahead of expiry,
and on startup with an expired bearer the persisted snapshot is painted while
the refresh runs in parallel. Tranche C's TTL change was dropped.

### A — one UOA verdict per bearer per recheck window (server)

- `request-admission.ts` stops passing `fresh: true`; the human admission's
  bounded decision (absolute UOA deadlines, never more than 60 s) is the
  verdict for the request. Local revocation checks stay per request.
- The organisation role and team roles come from that decision's
  entitlements; `authorizeUoaRequest` is no longer called on the
  selected-team path (it stays for `sessionAuthority: 'organization'` routes,
  which do not prepare human authority).
- `me` becomes lazy: built only when a route reads it, through the same
  bounded read; the directory and self-profile reads reuse one `/org/me`
  payload bounded by the same deadline.
- `Server-Timing` on every API response names the admission phases
  (`admission;dur=…`, `uoa;dur=…`, `db;dur=…`) so production can be measured
  without guessing.
- Documentation: `docs/standards/uoa-session-assurance.md`,
  `docs/testing/selected-team-admission.md`, `uoa-request-authorization.ts`'s
  own contract comment; `test:request-authority` call accounting updated.

Trade-off to state plainly: a membership UOA revokes takes effect within the
recheck window (≤ 60 s) instead of on the next request. Nessie-side logout,
deactivation and token-version bumps are unchanged.

### B — the sign-in chain carries its destination (server contract + browser)

Server (B1):

- `POST /api/auth/session` accepts `browserHandoff: { targetUrl }` and, when
  the exchanged session holds that team, answers with
  `tenantHandoff: { url }` — the target URL with the handoff fragment, built by
  the same checks as `POST /api/auth/tenant-handoff`. Otherwise the field is
  absent and the client uses its existing switch/reauthorisation path.
- `POST /api/auth/uoa/team` accepts `browserHandoff: true` and answers with
  `tenantHandoff: { url }` (team address from `resolveUoaTeamAddress`, landing
  on `/channels`) when the team has an address.
- The handoff proof carries the team it was verified for; redeeming it
  (`POST /api/auth/refresh { handoff }`, and `landingEntry`) answers with
  `tenantTeam: { externalOrgId, externalTeamId }`.
- `SessionPayload` (`@nessie/client-core`) gains the two optional fields.

Browser (B2):

- `/login?code=…` completes in place; `/login/completing` and `LoginRoute`'s
  redirect go away (native callbacks are unaffected — they never used it).
- A completed exchange with `tenantHandoff` assigns it at once; a completed
  switch with `tenantHandoff` likewise. `TenantReturnHandoff`'s leaving effect
  and `HostedBrowserEntry` become the fallback, not the path.
- The incoming handoff seeds `tenantHostKeys.team(...)` from `tenantTeam`, so
  the destination mounts without `GET /api/hosts/team`.
- One waiting surface: `TeamOpeningCard`, with the team's name and icon
  whenever they are known. `AdminShellLayout`'s admin-card,
  `HostedBrowserEntry`'s bare text and `ExternalAuthCompletionPage`'s glass
  panel are replaced by it. `index.html` paints the same card statically
  (CSS only, themed by `boot-theme.js`) so the bundle load is not a blank
  screen.
- `/login?return=…` shows the sign-in form immediately; the return is
  validated in the background and only the *leaving* step waits on it.

### C — return visits mount at once (browser)

- Startup with an unexpired bearer and a persisted `me` snapshot for that
  exact bearer applies the snapshot synchronously (`sessionState:
  'authenticated'`) and reconciles `GET /api/auth/me` in the background; a
  refusal withholds exactly as today. The snapshot is origin-scoped, keyed by
  the bearer's hash and cleared with the bearer.
- A bearer whose `exp` has passed goes straight to `POST /api/auth/refresh`;
  the doomed `/me` is not sent.
- `useTenantTeam` runs as soon as a bearer exists, in parallel with `/me`,
  and its answer is persisted per (origin, team path, user) beside the
  snapshot so a return visit to the same address needs neither before
  mounting.
- Proactive renewal also fires on `online` and on the first request after a
  background period, so a tab brought back does not pay a 401 round trip.
- Access token default TTL rises from 30 minutes to 12 hours
  (`auth.tokenTtlSeconds`); with per-request revocation checks and tranche A's
  recheck window, a short JWT no longer buys anything. Stated as a decision.

### E — one bundle, one language (build)

- Locale catalogues load lazily: the active language with the shell, the
  rest on switch (`admin/src/i18n`); `pnpm lint:translations` unchanged.
- Vendor chunking and `gzip`/`brotli` for `/admin-assets/` in the admin nginx
  config.

## Verification

- A: `test:request-authority`, `test:selected-team-admission`,
  `test:jwt-auth`, `test:auth-refresh` on `@nessie/api`; runtime
  `test:enterprise-sso`; `benchmark-jwt-admission.mjs` is unchanged in scope.
- B/C: admin unit suites for external auth, tenant return, session restoration;
  local headless `test:e2e:tenant-handoff`, `test:e2e:landing-entry`,
  `test:e2e:app-auth-recovery`, `test:e2e:session-team-recovery`,
  `test:e2e:admission-recovery`, `test:e2e:accounts`,
  `test:e2e:tenant-org-address`; native: `admin/test/native-external-auth`,
  `external-auth-callback`, `mobile` package tests.
- E: `pnpm --filter @nessie/admin build` size report before/after;
  `lint:translations`.
