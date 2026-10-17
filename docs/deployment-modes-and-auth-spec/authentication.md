# Authentication

> Part of [Deployment Modes and Authentication](overview.md).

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
- or expose both according to policy.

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
non-`local-bootstrap` auth provider is enabled. SSO login establishes the
provider-bound organization and team context; it does not turn a local
bootstrap owner or local membership row into UOA authority.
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

#### Membership and roles follow the configured authority

A genuine unbound local installation uses Nessie's local membership and role
management. A UOA-bound organization reads current membership and roles from
UOA, and management operations relay the admitted actor's subject assertion to
the exact target organization/team. Local organization/team membership rows
are transitional projections, not bound authorization or an alternate write
path. The [identity authority standard](../standards/team-model-identity-authority.md)
tracks the remaining readers and their data migration. Nessie-owned channel,
project, knowledge-space and dashboard grants remain product data and are
evaluated within the selected team's live authority.

### 4.3b Session token contract (JWT)

All deployment modes use JWT for session tokens.

#### Token format

HS256 session tokens use a server secret; see [token mechanics](session-tokens.md).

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
- app startup, API 401 recovery and request-admission `403`s ([admission recovery](admission-recovery.md))
  use one in-process single-flight coordinator, because a rotating refresh cookie may be
  consumed only once. Authenticated data queries mount only after session restoration completes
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
- the login debug button accepts an opaque one-off code or `{url,token}` JSON.
  UnlikeOtherAI consumes the app-bound code once within 30 minutes and issues
  an independent recipient refresh family. Nessie creates a fresh renewable
  session in a new account cookie slot. See [debug login](../standards/debug-login.md).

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
- **issuance fence:** local password issuance rechecks the exact password hash
  and active membership in an unbound organization under the per-user lock.
  UOA issuance instead locks and rechecks the linked Nessie account reference,
  stable subject, current UOA epoch, OrganizationPrincipal, and the exact
  external team-to-local-team binding. It does not require copied local member
  rows; the active org/team columns on the product link remain last-seen
  metadata, not session authority.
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
  second UOA call. A prepared in-memory team-roster receipt that expires before
  the locked binding update is retryable: the API returns `503`, leaves the
  refresh family and upstream credential unchanged, and the same cookie can
  retry with a fresh roster. Transient UOA/network failures likewise preserve
  the family and return `503`; a changed subject, a regressed epoch, or a
  malformed family proof returns `401` and erases it. Legacy UOA families
  without encrypted proof
  reauthenticate; [response recovery](../testing/uoa-session-refresh-recovery.md) covers cold starts.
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
  binding the same way an explicit switch does. `materializeUoaTeam` resolves
  the verified external organization/team to the stable local binding and the
  team's Nessie-owned anchor project. The stable principal reference and
  first-party account link are checked or advanced as required; no UOA profile,
  role, or membership copy is written. The binding advance then resolves the
  local organization/project/team or **fails closed** with
  `UoaLocalSessionBindingError`. A same-team renewal — every ordinary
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
  identity then idempotently resolves the target local organization/team
  binding and anchor project. UOA roles remain live authority; no local team
  member or role projection is written. The intent/source is rechecked immediately before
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
  UOA directory data is used only for presentation; it never authorizes a team
  switch or replaces the signed session identity. A bounded in-memory cache
  (`api/src/services/uoa-directory-cache.ts`, 30-minute entry lifetime and
  10,000-user LRU limit) may retain a previously verified directory between
  reads. It is process-local, never persisted, and never an authorization
  input. A cold or expired cache cannot reconstruct UOA-owned labels from local
  rows. Migration
  `20260815120000_drop_uoa_team_directory_mirror` removed the former
  `ProductAccountLink.metadata.teamDirectory` mirror.
  The cache is per process. A cold replica has no cached team labels until UOA
  can be read; a previously verified cached label is presentation data only.
  Local membership rows and names never reconstruct UOA's directory.
  UOA session and billing requests use IP-pinned `safeFetch` and allow zero
  redirects, so refresh credentials, domain hashes, app keys, and signed actor
  assertions are never forwarded to a redirect target.
- **team binding:** refreshed UOA access sessions resolve the exact local
  organization and team mapped from the verified external IDs and require the
  current UOA session identity and live exact-team standing. They never fall
  back to a user's first local membership. The first-party account link binds
  the encrypted relying-party credential to the stable subject and credential
  epoch; its active org/team columns are last-seen metadata, not team authority.
  Billing, delegated calls, activation, team enablement, and webhook routing
  derive access from the signed session family plus the current exact-team
  authority check and Nessie-owned grants.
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
- **signed out stays signed out:** the browser sets a marker beside its token
  store the moment a sign-out (or a refused foreign session) begins, before any
  revocation is awaited, and nothing renews automatically behind it — not the
  startup restore, the proactive rotation or a `401` retry — so a revocation
  that never landed cannot bring the session back. Only an explicit sign-in
  that applies clears it: the login screen, an added account, first-run setup,
  dev login, a one-off login code, or continuing as an account still signed in
  on the device. A page loaded behind the marker opens on the sign-in screen
  at once instead of waiting on a restore; a bearer still saved beside it is
  discarded, and the screen says the device was signed out.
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

#### Authenticated team-switch recovery (`expectedTeam`)

`POST /api/auth/session` also accepts an `expectedTeam { organizationId,
teamId }` discriminant for **team-switch reauthorization** — the browser
re-runs hosted UOA login for the target team while holding a current
Nessie session. It is valid ONLY as a complete `providerId: "uoa"` code
exchange accompanied by a live `Bearer` Nessie access token; every other shape
(password login, local provider, incomplete tuple) is refused before any
upstream exchange or local write. The invariant, in order:

1. **Bearer shape, before any DB traffic:** the bearer must be a live,
   unrevoked `uoa` session whose `uoaIdentity.tokenVersion` is a NON-NULL safe
   nonnegative integer; anything else is refused before the user-row read.
2. **Exchange discriminants, before billing:** the exchanged identity must
   match the bearer on the immutable UOA **subject** (never the possibly
   changed email), return a valid epoch no OLDER than the bearer's (a newer
   returned epoch from a concurrent device renewal is accepted; a regressed
   epoch is refused), and land on exactly the expected organization/team.
3. **Pre-billing fence (read-only):** under the user-session lock, the exact
   first-party Nessie `ProductAccountLink` in the bearer's EXACT **source**
   organization claim — never an ambient organization lookup and
   never an email lookup — must still be `linked` to the same subject with a
   non-null safe epoch no newer than the returned one. This is a statement
   about the bearer's own credential, valid even when the recovery targets a
   different org; it only spares a billing POST and is not the authority.
4. **Billing confirm** (the one network side effect) runs once the fence
   passes.
5. **Authoritative claim, inside the single recovery transaction:** after the
   exact external-org + external-team advisory locks, the transaction
   resolves the **TARGET** Organization from the verified team claim's
   external org id (creating it on a first entry — a cross-org
   reauthorization is legitimate under the per-UOA-org model; the bearer's
   own org claim is only the fallback scope for a claim with no external org
   id), then conditionally claims THAT org's link row (`organizationId +
   userId + productSlug + linked + same subject + non-null epoch <=
   returned`) with `updateMany`, advancing its epoch and refreshing the
   last-seen active tuple. When no link row exists in the target
   org (first entry — possibly into the Organization this very recovery just
   materialized), the claim CREATES it linked at the returned epoch, exactly
   as a first login's link sync would: there is no older state to fence
   against, and the unique (org, user, product) key turns a concurrent
   duplicate create into a transaction abort.
   The claimed row lock is held to commit; a concurrent epoch advance landing
   between the pre-billing read and the claim makes the claim match zero
   rows and aborts the whole transaction — organization materialization
   included. Only after the claim does the transaction resolve the target
   organization/team binding and create any required Nessie-owned defaults.
   The stable `OrganizationPrincipal` reference identifies the person locally;
   UOA retains profile, roles, hierarchy labels, and membership authority. A refusal
   therefore persists NO organization, target,
   membership, session, context, or cookie write — billing alone may already
   have run, which is safe because it is idempotent per exact subject tuple.

Recovery resolves the principal exclusively by the bearer's user id: it never
looks up, creates, or remaps a user by email, and the generic multi-product
link sync is skipped (the in-transaction claim is the only link mutation).

#### UOA organizations, teams and people

A UOA-backed session is bound to the verified UOA subject, organization, team
and token version. Nessie maps the stable external organization/team identifiers
to local tenant and team-owned product records. These references enable live
UOA reads; they are not a second directory. Bound organization, team and anchor
project names are nullable and must not be filled with UOA-owned labels. A
genuine unbound local installation retains its local identity and names.

Nessie resolves an existing local principal only through the stable UOA subject
reference. It does not match bound people by email or display name, create a
principal just to render a roster row, or use copied local profile or membership
fields as bound authority. Durable-data migrations clear UOA-derived
organization/team membership and team-anchor project membership projections;
database guards prevent those rows and copied profile fields from being
recreated for bound identities. Nessie-owned project grants remain product
data. See the [identity authority standard](../standards/team-model-identity-authority.md)
for migration and reader status.

Protected requests use the admitted organization and selected team. Current UOA
membership and roles decide bound human access; a grant or role in one team does
not grant access to another. Bound display name, email and avatar data is read
live for presentation, may be absent, and is never restored from a local copy.
An unavailable directory remains an availability result, not an empty roster or
a local fallback. Roster routes and invitation behavior are specified in the
[UOA roster and invitation contract](uoa-rosters.md).

Login, refresh and explicit team switching preserve the verified subject and
monotonic token-version checks while resolving the exact local organization and
team bindings. An encrypted, scoped and rotating UOA credential may be retained
when required by the relying-party flow; it is not a local password or profile
store. The signed session identity, not a last-seen product link, is authority
for protected work. A local identity/membership path applies only when the
organization and team are unbound and UOA is not configured.

Non-UOA OIDC providers retain their separately configured identity behavior.
They do not change the UOA rule that one external organization maps to one
local tenant and one external team maps to one local team.

UOA billing may return 401 when the actor epoch has advanced. The API preserves
that status, and the shared browser client performs exactly one single-flight
cookie renewal and one request retry. A second 401 or a rejected refresh is
terminal; transient refresh failures do not clear the local session.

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

### 4.6 Rosters and invitations

UOA's live roster, selected-team scope, invitation operations, local-install
boundary, and failure behavior are specified in the
[UOA roster and invitation contract](uoa-rosters.md). In short, a UOA-bound
request uses the admitted subject and exact team; local identity and membership
are available only in a genuinely unbound install.
