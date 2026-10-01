# Authentication

> Part of [Deployment Modes and Authentication](overview.md).

> Team isolation cutover: the UOA code-login route now uses fixed original
> source admission, live UOA profile/settings, exact-Team product homes and
> hashed account-slot refresh cookies. Refresh now retains the original SID,
> generation and Team. Explicit switching advances only the presented original
> SID into its independently verified target. Local bootstrap, global request
> wiring and the remaining source closures must land before backend promotion. The
> [API implementation record](../plans/2026-09-30-team-isolation/api-implementation.md)
> distinguishes verified source milestones from production delivery.

### Original UOA code-login boundary

`POST /api/auth/session` exchanges a UOA authorization code over the confidential
issuer channel. It verifies the original subject, client, organization, Team,
token epoch and live role before billing and again after upstream waits. Only
the actual exchange object retains a private, expiring issuer-result proof;
decoding or copying token claims cannot manufacture admission.

Fixed AUTH binds stable UOA references and issues the original session. The
same admitted Team creates its hidden channel root and person-owned Personal
Assistant. Fresh owners and admins initialize compiled organization policies;
an ordinary member's first login succeeds without borrowing management authority
or writing policy rows. SSO profile columns and local membership mirrors remain
empty. `/me` profile, settings, labels and Team choices come from live UOA reads.

The server sets the account slot through `refresh-cookie.ts`, stores only its
hash, and retains the encrypted original issuer family through AUTH215. The
JSON response contains the Nessie token and live `/me` data; issuer refresh
credentials remain server-side. Rejected origins and slots do not spend an
authorization code. A requested recovery target requires both the current
original bearer and its account-slot cookie; it uses the same fixed Team-switch
protocol as the existing team menu.

An ordinary issuer refresh must return its original organization and Team. A
different Team requires the explicit issuer Team-switch grant and exact target
verification. Local password sign-in and its provider doorway are available
only in an explicit local install with no enabled identity provider and no UOA
deployment configuration. Generic OIDC profile data cannot create a parallel
identity path beside UOA.

## 4) Authentication modes

### 4.1 Hosted default

Hosted Nessie should default to:

- `authentication.unlikeotherai.com` as the primary auth entrypoint,
- SSO-based login,
- optional step-up verification for privileged actions.

The login page remains visible before SSO so a person can choose the app
language. The SSO provider's own pages retain their provider-controlled copy.

### 4.2 Self-hosted auth model

Self-hosted Nessie must support a configurable provider system for authentication.

That means:

- one or more SSO providers may be configured,
- local deployments can choose their own identity provider,
- the login experience shows a language picker and the configured providers
  before opening SSO, including when a provider advertises `autoRedirect`.

Supported auth-provider concept shape:

- `providerId`
- `type`
- `label`
- `enabled`
- `autoRedirect`
- `issuerUrl`
- `clientId`
- `scopes`
- `mappingRules`

The public `GET /api/auth/providers` descriptor returns `providerId`, `type`,
`label`, `enabled`, `autoRedirect`, and a derived `url` — the authenticator's
public address (`issuerUrl` for OIDC/custom; the UOA base URL, `UOA_BASE_URL`,
for `uoa`). The admin Profile page renders this as the provider's friendly name
plus the URL as a subtitle.

Target provider types:

- OIDC
- SAML via gateway/adapter
- custom UOA adapter for `authentication.unlikeotherai.com`

### 4.3 Local login-page behavior

The login page stays visible before any configured provider is opened.

Reason:

- when running locally, operators may want a visible login page with multiple configured SSO choices,
- a person needs to choose the app language before leaving for SSO,
- local installs may also need a simpler bootstrap/admin onboarding flow.

Required config behavior:

- `auth.mode = hosted | selfHosted | local`
- `auth.autoRedirectToSso = true | false` remains a provider descriptor setting;
  the login screen still waits for a person to select a provider.
- `auth.providers = [...]`

### 4.3a Local bootstrap path

Fresh local installs need a concrete first-user bootstrap path even when no external SSO is configured yet.

This bootstrap path is mandatory for `nessie local up` to be usable on a fresh machine.

#### Bootstrap detection

The system is in bootstrap mode when the `users` table is empty. No config flag is needed — the condition is "zero users exist in the database."

#### Bootstrap flow

1. `nessie local up` starts the API.
2. The API detects zero users and generates a one-time bootstrap token (a cryptographically random UUID v4).
3. The launcher prints the token and the bootstrap URL to the console:
   ```
   First-time setup. Open this URL to create your owner account:
   http://localhost:4317/admin/bootstrap?token=<uuid>
   ```
4. The user opens the URL. `/admin` detects `bootstrapMode: true` from `GET /api/auth/me` (which returns a limited unauthenticated response during bootstrap — see below) and shows the bootstrap form.
5. The user enters: display name, email, password.
6. The frontend calls `POST /api/auth/bootstrap` with:
   ```ts
   {
     bootstrapToken: string;   // the UUID from the console
     email: string;
     displayName: string;
     password: string;
   }
   ```
7. The API validates:
   - the token matches the generated token,
   - no users or organization exist yet (prevents race conditions),
   - the token has not expired (15 minute TTL from generation).
8. On success, the API:
   - creates the owner user,
   - creates the default organization (deterministic ID),
   - creates the default project (deterministic ID),
   - creates the default team (deterministic ID),
   - binds the owner into all of them,
   - issues a JWT session token,
   - clears the bootstrap token from memory.
9. Returns `ApiResponse<{ token: string; me: MeResponse }>`.
10. `/admin` stores the JWT, seeds `AuthSessionProvider`, and redirects to the main UI.

Bootstrap initialization is serialized across API replicas with one
transaction-scoped PostgreSQL advisory lock. After acquiring the lock, the API
re-reads both the user and organization state and creates the initial user,
team hierarchy, memberships, board columns, and default policies in the
same transaction. A simultaneous local bootstrap loses that race with a `409
BOOTSTRAP_DISABLED`; simultaneous first UOA callbacks reuse the committed
organization and continue through the normal per-team and per-principal
locks. No caller may observe a partially seeded team.

#### Bootstrap mode detection from `/admin`

`GET /api/auth/me` during bootstrap (no `Authorization` header, no users exist) returns:

```ts
{
  data: {
    bootstrapMode: true,
    bootstrapUrl: '/admin/bootstrap'
  }
}
```

This is the only case where `GET /api/auth/me` returns a non-error response without authentication. Once any user exists, unauthenticated calls to `/api/auth/me` return `401`.

#### Bootstrap token rules

- generated once at API startup when zero users exist
- stored in memory only, never persisted to database — so bootstrap requires a
  **single API replica**: a token minted on one replica is `401 TOKEN_INVALID`
  on every other, and each replica logs a different bootstrap URL. Run one
  instance until the owner account exists (2026-09-05 review, FO3-9).
- UUID v4 format, compared with a timing-safe equality
- 15-minute TTL
- consumed on first successful use — cannot be reused
- if the API restarts before bootstrap completes, a new token is generated and printed

#### Post-bootstrap

After bootstrap, the install can:
- keep using local auth (email + password login via `POST /api/auth/session`)
  — **`local` mode only**, see below,
- switch to configured SSO providers,
- use local passwords only while no identity provider is enabled. Enabling UOA
  retires that independent password path; existing passwords do not become SSO
  credentials.

#### The local-password stack is gated to `local` mode

Local passwords exist for one reason: a fresh machine with no identity
provider has to be able to create its first human. Anywhere else the
authenticator owns identity, so the whole password stack is refused by the
**server**, not merely hidden from the login screen (which it already was —
the admin only offers the password form when the `local-bootstrap` provider is
advertised, and it is advertised in `local` mode only). When
`config.mode !== 'local'`:

| Route | Response |
|---|---|
| `POST /api/auth/session` (password branch) | `403 PASSWORD_AUTH_DISABLED` |
| `POST /api/users` (creates an account **with** a password) | `403 LOCAL_USER_CREATION_DISABLED` |
| `POST /api/auth/password` (password change) | `403 PASSWORD_AUTH_DISABLED` |

Notes on the shape of each refusal:

- The login gate is scoped to the **password branch** — a request carrying a
  `providerId` still runs the SSO code exchange unchanged. It refuses before
  the account is looked up, so it is not an account-existence oracle, and it
  refuses a request with no credentials at all rather than answering
  `400 PASSWORD_REQUIRED`, which would advertise a prompt the deployment will
  never honour.
- `POST /api/users` is refused after the owner check and before the body is
  parsed: members join a non-local install through SSO or an invitation, never
  by an owner typing somebody a password. (Replacing this route with the UOA
  invitation API is phase 5 of the gap analysis; the gate is what stops the
  bleeding meanwhile.)
- `POST /api/auth/password` is refused before the body is read and before an
  attempt is metered — there is no local password to change.

Bootstrap itself needs no mode gate and does not have one: `resolveBootstrapState`
already returns `null` (disarming bootstrap mode entirely) whenever any
non-`local-bootstrap` auth provider is enabled, and first SSO login provisions
the owner instead — a first UOA login materializes its per-UOA-org
Organization with the first materializer as owner, and a first team-less
SSO login seeds the shared bootstrap org (`initializeSharedOrganization`).
Every SSO-configured
deployment — including production, which is `selfHosted` with UOA — therefore
never reaches the bootstrap password at all.

The one combination the gate changes in practice is a `selfHosted`/`hosted`
install with **no** SSO provider configured: it still bootstraps an owner with
a password (bootstrap is armed, because no external provider is enabled), but
that password can never be used to sign in again — the owner rides the session
and refresh cookie the bootstrap exchange issued, and must configure an SSO
provider before it lapses. That is the deliberate consequence of scoping local
passwords to `local` mode; an install that wants a durable password login is a
`local` install. Resolved as ambiguity 1 of
[the UOA SSO gap analysis](plans/2026-08-14-uoa-sso-gap-analysis.md).

#### Membership and roles are gated to `local` mode

Same reasoning, one level up: outside `local` mode the identity provider owns
org/team membership and roles, and the local rows are a **projection** of the
verified session claims (next section). A local write would therefore be
reverted at the next login or token rotation, so the server refuses it rather
than pretending it took. When `config.mode !== 'local'`, each of these answers
`403 LOCAL_MEMBERSHIP_MANAGEMENT_DISABLED` ("Membership and roles are managed
in your identity provider."):

| Route | What it mutated locally |
|---|---|
| `PATCH /api/users/:userId` | organization role |
| `POST /api/users/:userId/deactivate` | membership kill-switch |
| `POST /api/users/:userId/reactivate` | membership kill-switch |
| `POST /api/teams/:teamId/members` | team roster + role |
| `POST /api/projects/:projectId/members` | project roster + role |
| `DELETE /api/projects/:projectId/members/:userId` | project roster |

The gate sits after the owner check and before any body parse or database read
(`api/src/routes/membership-mode-gate.ts`), matching the password gates above.
Consequences worth stating:

- The **last-active-owner invariant** (`LAST_OWNER`, enforced atomically under
  a `FOR UPDATE` lock on the org's owner rows) is now a `local`-mode rule for
  these routes. The service functions are untouched, and the same owner lock is
  reused as a floor by the UOA role projection (see below).
- **`ChannelMember` is deliberately not covered.** A channel is a Nessie
  product concept, not a UOA roster, and stays mutable in every mode. So do
  knowledge-space and dashboard grants.
- Reads are untouched: `GET /api/users` and the team/project listings still
  work, because a non-local deployment still has to *show* its roster (phase 5
  re-points that read at the UOA roster API).

### 4.3b Session token contract (JWT)

All deployment modes use JWT for session tokens.

#### Token format

JWT signed with HS256 using a server-side secret.

Claims:

```ts
{
  sub: string;           // userId
  org: string;           // organizationId
  proj: string;          // projectId
  team: string;          // teamId
  roles: string[];       // role IDs
  iat: number;           // issued at
  exp: number;           // expiry
}
```

#### Token lifecycle

- the access JWT is **short-lived**: default 30 minutes, configurable via `NESSIE_AUTH_TOKEN_TTL`
- issued by `POST /api/auth/session` (login), `POST /api/auth/bootstrap` (first user), `GET /api/auth/dev-login`, `POST /api/auth/switch-context`, `POST /api/auth/uoa/team`, and `POST /api/auth/refresh`
- sent by the client as `Authorization: Bearer <token>` header on every request
- alongside the access token, every minting route sets a **rotating refresh token** in an httpOnly cookie (`nessie_refresh`, or the sign-in's own `nessie_refresh_<slot>` — see "Multiple signed-in accounts" below — scoped to `/api/auth`); the client silently renews via `POST /api/auth/refresh` on app start, before the access JWT expires, when a request receives a 401, and when a resumed app is already within its renewal window
- app startup and API 401 recovery use one in-process single-flight coordinator,
  because a rotating refresh cookie may be consumed only once. Authenticated
  data queries mount only after session restoration completes
- a production Tauri window is pinned to the top-level hosted admin origin
  `https://app.nessie.works`, rather than an embedded `tauri://localhost`
  bundle. The latter makes the API refresh cookie third-party in macOS WebKit,
  where tracking prevention blocks it; development continues to use the local
  Vite origin and its same-origin API proxy
- only an explicit `401` from `POST /api/auth/refresh` proves that the saved
  session is no longer renewable and clears client credentials. Network errors,
  rate limits, and server failures preserve the stored access token and retry
  restoration with bounded backoff. Provider discovery belongs to the login
  query, retries independently, and never participates in session state
- the installed mobile shell exposes an explicit **session debug import** on
  the unauthenticated login surface. It accepts the JSON produced by the
  authenticated Session debug panel, compares its `apiBaseUrl` with the
  configured API, extracts only `tokens.accessToken`, and validates that bearer
  through the configured API's `GET /api/auth/me`. Dumped claims, identity,
  context, cookies, and storage are never applied or sent. The validated token
  is marked imported/nonrenewable, so 401 recovery never tries an unrelated
  WebView refresh cookie; it is cleared at its JWT expiry. Imported debug
  sessions also do not create a durable native push-device registration,
  cannot switch team scope, and sign out locally without revoking any
  ambient refresh family. To inspect another team, copy a dump while that
  team is active on the source device

#### Refresh tokens (rotating, server-tracked)

- the refresh token is an opaque 256-bit value; only its SHA-256 hash is stored (table `refresh_tokens`), never the raw value
- TTL default 30 days, configurable via `NESSIE_AUTH_REFRESH_TOKEN_TTL`; every
  successful rotation renews that window, so an active session can continue
  without a fixed absolute expiry
- **rotation:** each `POST /api/auth/refresh` atomically consumes the presented token and issues a deterministic HMAC-derived successor in the same `family_id`, returning a fresh access token + a new refresh cookie. Only hashes are stored; the server can reconstruct a successor only from the predecessor cookie and its auth secret. The original login provider is preserved across refresh; org/role membership is re-resolved each time
- **lost-response/concurrency grace:** for 60 seconds after rotation, replaying a just-consumed predecessor reissues the current verified live descendant. The replay also places a 60-second rotation barrier on that descendant, so a concurrently held current cookie returns the same value even when its HTTP response is delivered after the predecessor response. This makes overlapping WebView lifecycles and lost HTTP responses idempotent without creating multiple live successors
- **cross-replica serialization:** every family decision takes a PostgreSQL
  transaction-scoped advisory lock. Security-sensitive issuance, password
  change, deactivation, and user-wide revocation take a separate per-user lock
  before sorted family locks. This fixed order prevents a second API replica
  from issuing a session after revocation or racing logout past a rotation
- **reuse detection:** presenting an already-revoked token after that 60-second grace, or presenting a token whose replacement chain is missing, cyclic, cross-family, or does not match the derived token hash, revokes the entire family and forces re-login
- **UOA renewal:** a new UOA login must return an opaque refresh credential and
  nonnegative `tv`. Nessie encrypts the upstream credential with AES-256-GCM in
  `uoa_session_credentials`, coupled to one local family and its current local
  token; it never enters the browser. Each active local rotation uses one short
  family-locked preflight, obtains UOA's exact-context replay-safe successor
  **outside every database transaction**, validates the immutable `sub` and the
  monotonic `tv` epoch, then uses a second short locked
  compare-and-swap to atomically advance the stable product-link epoch,
  encrypted credential, and deterministic Nessie successor. If an ancestor
  replay installs the local cookie barrier while renewal is in flight, finalize
  keeps that cookie and adopts the exact UOA successor in place; it never drops
  an accepted upstream rotation. Concurrent calls may reach UOA with the same
  credential, but identical finalizers converge, so SSO latency cannot pin the
  database pool. A replay of the
  local predecessor returns the already-committed local successor without a
  second UOA call. Transient UOA/network failures preserve the family and return
  `503`; a changed subject, a regressed epoch, or a malformed family proof
  returns `401` and erases it. Legacy UOA families without encrypted proof
  reauthenticate.
- **Team drift on renewal is adopted, not refused** (estate-wide rule;
  water, DeepSignal and DeepTest behave the same way). When the successor
  proves the **same subject** and a **non-regressed epoch** but carries a
  **different `org`/`team`**, Nessie adopts it and the session converges on the
  team UOA just proved. Two reasons, both load-bearing:
  - Nessie has a silent team switch, so drift is the *ordinary* way a
    committed switch — or a UOA-side team change — surfaces on the next
    refresh. Refusing turned a **successful** switch into a logout.
  - The team is not an identity claim. Substitution is caught by the two
    checks that actually prove identity — subject equality and epoch
    non-regression — and those remain strictly enforced at every layer
    (`uoa-session.ts` `refreshUoaSession`, `refresh-token-uoa.ts`
    `validateUoaRefresh`, `uoa-session-context.ts`
    `advanceUoaLocalSessionBindingInTransaction`). Either violation still
    revokes the family and returns `401`.

  Adoption is not a relaxation of local tenancy: it re-derives the local
  binding the same way an explicit switch does. The successor's team is
  materialized through `materializeUoaTeam` (the exact
  `Team.externalTeamId`/`externalOrgId` and `Organization.externalOrgId`
  mapping, plus the login's first-party account-link sync), and the binding
  advance then resolves the local organization/project/team or **fails closed**
  with `UoaLocalSessionBindingError`. A same-team renewal — every ordinary
  rotation — skips materialization entirely and is unchanged. An **explicit**
  team switch keeps exact-target equality (requirement 2d below): that
  request named a team, so anything else is still a refusal.
- **UOA team rescoping:** authenticated UOA sessions switch without a
  browser login through `POST /api/auth/uoa/team` with external
  `{ organizationId, teamId }`. The access bearer and httpOnly cookie must bind
  to the same user, provider, session id, and exact encrypted source
  `{sub, org, team, tv}`. Under the family lock, Nessie creates one
  `uoa_team_switch_intents` row bound to the source credential generation,
  current local-token id, and upstream-token hash before any external call.
  After direct Nessie access is confirmed, Nessie calls UOA's existing token
  endpoint with
  `grant_type=urn:unlikeotherai:params:oauth:grant-type:team-switch`, the
  opaque refresh token, and the exact target. The authoritative switched
  identity then idempotently materializes the target local team, including
  its claimed team role. The intent/source is rechecked immediately before
  every credential-bearing call. Finalization uses the same
  deterministic local rotation funnel as ordinary refresh and atomically
  rescope-updates the family proof, first-party link epoch/last-seen team,
  local cookie successor, and intent deletion. An ordinary refresh that finds a
  live intent resumes that exact switch; without one it adopts whatever
  immediate child UOA proves for the same subject and epoch (drift rule above).
  If an ordinary same-scope rotation already won,
  its adoption and exact-intent cancellation are one transaction. Safe target
  refusals (`TEAM_NOT_AVAILABLE`, `INTERACTION_REQUIRED`, or
  `TEAM_SWITCH_CONFLICT`) never revoke the source family; only
  proof-gap answers (`INTERACTION_REQUIRED`, `NO_REFRESH_TOKEN`,
  `INVALID_REFRESH_TOKEN`, and `TEAM_SWITCH_REAUTH_REQUIRED`) enter the
  same exact-target in-app reauthorization flow. The current Nessie session is
  retained: only the UOA proof step opens the system browser. A **successful**
  reauthorized switch lands on `/channels`, exactly as a silent switch does —
  the session is now scoped to the target team, where the originating
  channel, thread, or document route does not exist. The route where switching
  began is captured for the unhappy path only: cancellation, provider failure,
  or a target mismatch returns there with the session untouched, because
  nothing changed. None of them ever logs out or applies a different team.
  After UOA accepts a switch, transient local materialization failures retain
  the intent for exact replay, while a permanent local binding collision
  revokes the now-unrecoverable source family rather than retaining a consumed
  upstream credential.
  Every successful UOA renewal also reads `/org/me` with the fresh access token
  and replaces the cached team directory used by the switcher, so
  membership removals and avatar/name changes appear without a new login. That
  directory is display-only and never authorizes a switch. If the optional
  directory read is unavailable, Nessie retains the last verified copy while
  continuing the independently authorized token rotation.
  **The directory is UOA-owned data, so it lives only in a bounded in-memory
  cache** (`api/src/services/uoa-directory-cache.ts`: per user, 30-minute TTL,
  LRU-bounded at 10,000 users), written at login and at every rotation
  — including a team switch — and read by `GET /api/auth/me`. It is never
  persisted; migration
  `20260815120000_drop_uoa_team_directory_mirror` removed the former
  `ProductAccountLink.metadata.teamDirectory` mirror.
  The cache is per process: each API replica repopulates from its own logins and
  rotations, and a replica that has not yet served one for a user answers from a
  **degraded fallback** derived only from data Nessie owns — the user's own
  `TeamMember` rows joined to `Team.externalTeamId` / `externalOrgId`, with
  the local team name as the label and UOA's deterministic per-team image URL as
  the avatar. A team the person is entitled to in UOA but has never opened
  in Nessie has no local Team row and therefore appears only once a rotation
  refreshes the real directory.
  UOA session and billing requests use IP-pinned `safeFetch` and allow zero
  redirects, so refresh credentials, domain hashes, app keys, and signed actor
  assertions are never forwarded to a redirect target.
- **team binding:** refreshed UOA access sessions resolve the exact local
  team mapped to the signed external org/team and require live user, project,
  team, organization, and Nessie product-link membership. They never fall back
  to the user's first membership. The one account link per user/product proves
  stable subject/status/credential epoch only; its active org/team columns are
  last-seen metadata and cannot invalidate a simultaneous family in another
  team. The product link may mirror a newer epoch after a valid refresh, but it
  never supplies session identity. Billing, delegated calls, activation, team
  enablement, and webhook routing all derive team authority from the signed
  family plus the exact Team mapping.
- **revocation:** `DELETE /api/auth/session` (logout) is public. With an
  authentic signed Bearer it revokes exactly that session's `{sub, sid}`; an
  expired access TTL does not prevent this exact revocation, and the ambient
  refresh cookie is not consulted. With **no usable Bearer** — the ordinary
  case of a tab left idle past the 30-minute access TTL — it instead revokes
  the family named by the refresh cookie the request presented, because that
  cookie is the durable credential and a logout that left it live would be a
  logout in name only. This is safe against the older-instance race: a browser
  attaches the cookie value that existed when the request was *sent*, so the
  family revoked is always the presenting one, never a newer login's. Logout
  still sends no cookie-clear header, for the same reason it never did — a
  delayed logout response must not erase a newer login's same-name cookie; a
  now-revoked cookie is cleared by `POST /api/auth/refresh` on its next 401.
  Either way the response is `204`. The frontend
  clears its local session immediately, while every authenticated request also
  requires a live, unrevoked, unexpired refresh row for the Bearer `sid`, so the
  logged-out access JWT stops working without changing another session's user
  generation. Password change, user deactivation, explicit session revocation,
  expiry, and reuse detection erase matching local families and encrypted UOA
  credentials atomically. UOA sessions additionally carry immutable
  `uoaIdentity { subject, organizationId, teamId, tokenVersion }` proof.
- **credential retention:** startup and five-minute bounded sweeps take each
  candidate's family lock, retain hash-only local token history, revoke any
  remaining live row, and erase encrypted UOA state once either the upstream
  credential or current local token has expired
- cookie attributes: `HttpOnly`, `SameSite=None; Secure` in hosted/self-hosted (admin and API are different subdomains), `SameSite=Lax` over http in local (same origin via the Vite proxy)

#### Multiple signed-in accounts

Each of a browser's sign-ins keeps its family in its own `nessie_refresh_<slot>`,
named per request by `x-nessie-account-slot` (absent: `nessie_refresh`, as
above). The contract is [multiple-accounts.md](multiple-accounts.md).

#### Active project/team

- `proj` and `team` claims are the user's **active** project and team, not their only one
- local/non-UOA project/team switching: `POST /api/auth/switch-context` with `{ organizationId, projectId, teamId }` → issues a new JWT with updated claims (and rotates the refresh cookie)
- UOA team switching: `POST /api/auth/uoa/team` with external `{ organizationId, teamId }` → rescope-rotates the bound UOA/local refresh family and issues the corresponding JWT without leaving the app
- the active project/team determines the default scope for channel listing, agent discovery, and policy evaluation

#### Server-side signing secret

- generated automatically on first launch if not set
- stored as `NESSIE_AUTH_SECRET` env var or in the config file
- if the secret changes, all existing tokens become invalid (users must re-login)

#### Login flow (post-bootstrap)

`POST /api/auth/session`:

```ts
// Request
{ email: string; password: string; providerId?: string }

// Response — ApiResponse<{ token: string; me: MeResponse }>
```

The email + password shape above is **`local`-mode only**. On any other mode
the route answers `403 PASSWORD_AUTH_DISABLED` before looking the account up
(§4.3a, "The local-password stack is gated to `local` mode"); the SSO branch
below is unaffected and is the only way into a hosted or self-hosted install.

For SSO providers, the flow is:
1. frontend requests an authorize URL with PKCE and an explicit redirect URI
2. web frontend navigates to the SSO provider and returns to `/login?code=...`
3. Tauri desktop opens the authorize URL in the system browser and returns via
   `nessie://auth/callback?code=...`
4. frontend calls `POST /api/auth/session` with `{ providerId, code, codeVerifier, redirectUri }`
5. API exchanges code for user info, creates or matches the user, issues JWT

The always-mounted callback owner handles web `/login`, Tauri deep links, and
the iOS/Android WebView bridge through the same single-claim completion path.
External authorization is single-flight until callback completion conclusively
clears the pending intent. The intent survives an app or WebView reload, and a
native callback is retained and redelivered until the SPA acknowledges completed
handling. A bounded session-scoped cache of completed callback proofs suppresses
a redelivery after a lost native acknowledgement before it can claim a newer
intent; a second launch cannot replace the verifier for a state-less UOA callback.
The native shell appends its WebView completion sentinel on a new line and every
delivery builder terminates its source, so callback delivery cannot be swallowed
by injected-script parsing. A malformed native URL or a callback whose pending
intent has expired is a visible terminal result ("Sign-in expired, please try
again") that releases the login control; it is acknowledged but never recorded
as a completed replay proof.
Callbacks wait for startup session restoration when they carry an authenticated
team target; a target callback can only call the bearer-authenticated
recovery exchange and can never fall back to ordinary login.

#### Original Team switch and authenticated recovery (`expectedTeam`)

The existing team menu calls `POST /api/auth/uoa/team` with the exact external
`{ organizationId, teamId }` target. The route independently verifies its
Nessie bearer and selected account-slot cookie. Both must name the same stable
person, original SID, selection generation, original organisation/Team and UOA
subject/epoch. A same-person cookie from another login grants nothing. Origin,
slot, strict target validation and the real BOOT-bound request counter run
before the issuer grant.

AUTH21730 prepares a one-use, twenty-second intent from that actual cookie and
its encrypted original issuer family. The fixed intent captures the original
SID/generation, provider, family generation, predecessor hash, current family
head and exact requested target. It shares the original family's transaction
locks with refresh/settings relay. A pending switch cannot race a second switch
or another relay against the same issuer predecessor.

The confidential UOA Team-switch grant must return the same subject, a
monotonic issuer epoch and exactly the requested target. Only the actual issuer
exchange retains the private expiring proof. Live membership and modeled roles
are independently checked before billing and again after upstream waits,
retaining the same original admission throughout. A changed subject, stale
source, copied exchange or unknown role refuses before target binding.

The fixed consumer locks and rechecks the original receipt, source SID,
original family and target issuer intent against elapsed database time. It
advances only that SID's selection generation, installs the exact target
binding, retires only its old family and mints a new target cookie family.
Other signed-in SIDs remain independent. The server-issued native registration
generation (`pv`) advances with this explicit selection; ordinary refresh keeps
it unchanged. Old-generation bearers and cookies can no longer authorize
content. Original ownership proofs and recovery keys remain separate protocols.

Under the newly admitted target, the existing home factories create or reuse
that Team's product root and person-owned Personal Assistant. Live `/me` and
the JWT name only the admitted target. The JSON response contains no issuer
refresh material, private intent or encrypted family. Target-source retirement
while settings are read prevents returning success. Refusals never clear a
sibling account slot or a successor cookie.

`POST /api/auth/session` accepts `expectedTeam` only for a complete UOA code
exchange accompanied by that same original bearer and account-slot cookie.
It prepares and consumes the same fixed handoff, verifies the same subject and
exact target, and retains the same SID. An ordinary login cannot impersonate
this recovery flow. Password/local providers, missing credentials and
incomplete tuples refuse before spending the code.

An issuer interaction requirement leaves the original source recoverable;
the short predecessor lease must expire before another attempt. A definitive
invalid-source refusal retires only the same retained original SID. An
unavailable issuer or a target-specific refusal does not authorize clearing
other accounts or borrowing a later login of the same person.

#### UOA organisations and canonical Teams

UOA is the sole durable authority for human identity, profiles, memberships,
invitations and organisation/Team hierarchy. One UOA organisation binds to one
local `Organization` through its stable external ID; one UOA Team binds to one
real local `Team` inside it. These rows store only structural references.
Hosted names, email, avatar and personal preferences are read live through UOA;
local `User` profile columns, local memberships and `ProductAccountLink`
mirrors do not supply authority or receive duplicate identity data.

A Project is product content inside one real Team. Canonical private PA rooms,
shared channels, agents and product roots are ensured only under the original
admitted Team. Repeated entry reuses those roots while another login receives
its own SID. A sibling Team in the same organisation has independent content
and private conversations. Organisation owner/admin management parity never
widens Team content access or another person's private data.

The UOA configuration retains the upstream team chooser and self-service
creation flags. A Team creation command uses AUTH211's original-authorizer
intent and UOA's actual creation response; it does not create local hosted
memberships or retarget an existing session. An explicitly installed local
instance with no IdP retains its separate, unbound organisation and deliberately
local identity mode. Hosted login never falls back to that identity path.

Organisation policies are inherited configuration. Fresh owners/admins can
install the exact compiled defaults through POLICY216; an ordinary first
member signs in with explicit baseline policy semantics without fabricating
ownership. Profile/settings changes go through the UOA relay's original
family receipt, with checks before and after each upstream operation.

These source milestones remain distinct from backend promotion. The full
request/credential, local bootstrap, ingress and metadata-purpose closures and
historical checkpoint must also pass their committed cutover proof. The
[API implementation record](../plans/2026-09-30-team-isolation/api-implementation.md)
records the exact verification tier; controlled UOA transport does not prove
live-provider behaviour.

### 4.3c Fastify auth middleware

The API uses a Fastify `preHandler` hook for authentication.

#### Request decoration

```ts
// Fastify decorator
fastify.decorateRequest('actorContext', null);

// Type
declare module 'fastify' {
  interface FastifyRequest {
    actorContext: AuthorizedActionContext | null;
  }
}
```

#### Auth hook behavior

On every request:

1. Check if the route is marked public (see below). If public, skip auth.
2. Extract `Authorization: Bearer <token>` from headers.
3. If missing or malformed: return `401 { error: { code: 'AUTH_REQUIRED', message: 'Missing or invalid authorization header' } }`.
4. Verify and decode the JWT using the signing secret.
5. If expired: return `401 { error: { code: 'TOKEN_EXPIRED', message: 'Session expired' } }`.
6. If signature invalid: return `401 { error: { code: 'TOKEN_INVALID', message: 'Invalid session token' } }`.
7. Look up the user by `sub` claim in Postgres (to ensure they still exist and are not disabled).
8. If user not found: return `401 { error: { code: 'USER_NOT_FOUND', message: 'User no longer exists' } }`.
9. Construct `AuthorizedActionContext` from JWT claims + generate `requestId` (UUID v4).
10. Attach to `request.actorContext`.

#### Public routes (no auth required)

- `GET /api/health`
- `GET /api/auth/providers`
- `GET /api/auth/me` (during bootstrap mode only — returns bootstrap detection response)
- `POST /api/auth/bootstrap`
- `POST /api/auth/session`
- `POST /api/auth/refresh` (identity comes from the httpOnly refresh cookie, not a Bearer token)
- `DELETE /api/auth/session` (logout; exact signed Bearer `{sub, sid}`
  revocation, falling back to revoking the presented refresh cookie's family
  when no usable Bearer is supplied)
- `GET /api/mcp/oauth/callback` (provider redirect; it consumes a single-use,
  server-stored OAuth state token and has its own per-IP rate limit)

Mark public routes with a Fastify route option:

```ts
fastify.get('/api/health', { config: { public: true } }, handler);
```

### Rate limiting

One limiter governs the whole API: the Postgres-backed fixed-window counters in
`api/src/services/rate-limit.ts`, so replicas share a counter, IPv6 identities
collapse to their `/64`, lockout transitions are audited, and every threshold is
a `config.api.rateLimit.<bucket>` rule tunable by `NESSIE_RATE_LIMIT_*`. There
is no second in-process limiter (there was one, with its own thresholds and its
own IP keying, on four routes — 2026-09-05 review, FO3-3/FO4-1).

Buckets pair with their config rule in exactly one table,
`api/src/routes/auth-rate-limit.ts`: a bucket without a matching rule does not
compile. The global hook applies that table at **`onRequest`**, before the JSON
body parser and before multipart, so a 429 costs nothing to serve.

Coverage is a property of the route, not of who remembered:

- a route declaring `config.public` is limited — `publicRouteIp` is a generous
  per-IP flood ceiling that applies unless the table names something tighter;
- routes the table names (`GET /api/auth/me`, thread message create, agent
  writes, mailbox discovery, the trigger / comms / board-source / agent-mail
  webhook intakes, the executor-daemon session routes) carry their own bucket;
- a handler that guards itself as well (login, refresh, bootstrap, SSO
  authorize, MCP OAuth, subscription device codes) keeps its own tighter bucket
  **in addition to** the public floor — the floor is never a replacement.

The client identity is Fastify's resolved `request.ip`, which honours
`X-Forwarded-For` only as far as `NESSIE_API_TRUSTED_PROXY_HOPS` allows. The
store fails **open**: a rate-limit outage must never take the login surface down
with it.

The auth hook checks `request.routeOptions.config.public` and skips validation if true.

#### Actor context construction

From a decoded JWT with claims `{ sub, org, proj, team, roles }`:

```ts
const actorContext: AuthorizedActionContext = {
  actor: {
    actorType: 'user',
    actorId: sub,
    roles: roles,
  },
  tenant: {
    organizationId: org,
    projectId: proj,
    teamId: team,
  },
  actionContext: {
    requestId: generateUuid(),
  },
};
```

Route handlers enrich `actionContext` with request-specific fields (`channelId`, `agentId`, `threadId`, etc.) from path params or body before passing to service layer.

### 4.3d Phase 1 single-user simulation mode

Phase 1 may run in a single-user simulation mode after bootstrap.

Meaning:

- one real authenticated owner account exists,
- the broader org/project/team structure exists in the data model,
- but the install may operate with deterministic default container records instead of full multi-user setup.

Allowed Phase 1 approach:

- create one default organization,
- create one default project,
- create one default team,
- bind the owner user into them automatically,
- let channels and agents live inside that default containment model.

These IDs may be deterministic reserved IDs for local/bootstrap installs.

Guidance:

- deterministic seeded IDs are acceptable,
- avoid ad hoc per-page or per-feature fake identity generation,
- all actor context should resolve from the same auth/session source.

### 4.4 Model/provider auth separation

User authentication and model-provider authentication are separate concerns.

- user auth = who may enter and use Nessie,
- model auth = which API keys or provider accounts Nessie may use at runtime.

Model-provider auth should stay in the secret system, not in end-user SSO config.

### 4.5 Single source of truth for identity

There must be one canonical auth/session source for the product.

Rules:

- login state comes from one backend auth/session contract,
- current user identity comes from one canonical `me` endpoint,
- current org/project/team context comes from the same canonical session payload or follow-up bootstrap payload,
- frontend apps must consume this through one shared auth/session module.

Do not do this:

- every page calling its own auth helper,
- multiple frontend-only sources of truth for current user,
- ad hoc classes that separately reconstruct reusable auth/user objects.

Required Phase 1 contract shape:

- session token or equivalent credential
- `GET /api/auth/me`
- one shared frontend auth/session provider in `/admin`
- one canonical actor context passed to agent/runtime calls
- `GET /api/auth/me` returns `ApiResponse<MeResponse>` from [shared-type-contracts-spec.md](./shared-type-contracts-spec.md)

### 4.6 Rosters and invitations are UOA API features in UOA deployments

In a deployment whose provider is UnlikeOtherAI, UOA is the authority for human
identity, organisation/team membership, team rosters, and invitations. Nessie
persists none of it and offers no local substitute:

- **The roster is a live read.** `GET /api/team/members` joins UOA's team
  detail (`GET /org/organisations/:orgId/teams/:teamId`, which carries the team
  roles) with the organisation membership list
  (`GET /org/organisations/:orgId/members?status=all`, which carries names,
  emails, and lifecycle status). Every field is display-only; nothing is
  written to a local table.
- **People are matched by UOA subject.** Every route takes the subject in the
  path (`/api/team/members/:uoaSub/...`). Never a local user id, never an
  email lookup against local rows — an IdP-asserted email is the documented
  account-takeover shape.
- **The UOA team comes from the actor's own session team.** `Team.externalOrgId`
  + `Team.externalTeamId` are the only mapping; a team without both, or a
  deployment with no UOA credentials, answers `404 TEAM_NOT_LINKED`.
- **Invitation acceptance is hosted by UOA.** Nessie creates, lists, resends,
  revokes, approves, and denies invitations; it never mints, stores, or renders
  an invitation token and has no accept page. `deny` covers the
  member-initiated invites still awaiting approval; **revoke**
  (`POST /api/team/invitations/:inviteId/revoke` →
  `DELETE /org/organisations/:orgId/teams/:teamId/invitations/:inviteId`)
  withdraws one that was already sent — idempotent, so revoking twice is still a
  success, while an invitation that has already been accepted answers
  `409 INVITATION_ALREADY_ACCEPTED` (that person is a member now; removal is a
  different operation) and an unknown or foreign invite id a generic `404`.
- **Local-mode deployments are unchanged.** Without a UOA session the Members
  page keeps the local list and `POST /api/users`; §4.3a's password bootstrap
  still applies to installs with no IdP.

**Backend mode, and why the local gate is load-bearing.** Nessie holds a bound
UOA refresh credential and deliberately never a spendable end-user access
token, so these `/org/*` calls run in UOA's *backend mode*: the domain-hash
bearer alone, with `X-UOA-Access-Token` **omitted entirely** — a present but
blank header is a malformed credential and answers `401 MISSING_ACCESS_TOKEN`.
Backend mode is opt-in per domain through `org_features.backend_org_management:
true` in the signed config JWT (`api/src/services/uoa-auth.ts`), which is a
second secret in the path: stealing the domain-hash bearer does not turn the
flag on. Backend mode has **no acting user**, so UOA applies no owner/admin
check of its own and records the mutation as `actor_user_id: null` with
`uoa_actor: { via: "domain_backend" }`. Nessie's own owner/admin gate in
`api/src/routes/team-members.ts` is therefore the only authorization on
every mutation, exactly as with the team avatar relay (§ `docs/done/2026-07-25-uoa-team-avatar.md`).
The roster read itself is open to any member of the team.

Egress follows the standard rule: `safeFetch` with `maxRedirects: 0` and a
10-second timeout (`@nessie/team-admin` `uoa-org-roster.ts`, re-exported
by `api/src/services/uoa-org-roster.ts`). Upstream 4xx becomes
`TEAM_MEMBERS_REJECTED`; a transport failure, 5xx, or unparseable body
becomes `502 UOA_DIRECTORY_UNAVAILABLE` — never a silently empty roster.

**Agents read the same roster.** The personal assistant's `people_search`
(`worker/src/run/pa-tools/people.ts`) calls the same
`resolveUoaRosterTeam` + `listTeamMembers` seam — the roster module
lives in `@nessie/team-admin` precisely because the worker cannot import
`api/src/services/*`. On a UOA-linked team the tool filters the live roster
(bounded 60-second in-memory cache per org/team) and keys results on the UOA
subject, joining `User.uoaSub` only to surface the local `userId` other tools
take; a failed UOA read is reported in words and never silently answered from
local rows. The local user search remains only for teams that are not
UOA-linked (local mode).
