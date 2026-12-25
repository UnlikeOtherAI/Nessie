# Authentication

> Part of [Deployment Modes and Authentication](overview.md). Related: [auth-providers.md](auth-providers.md), [session-tokens.md](session-tokens.md), [multiple-accounts.md](multiple-accounts.md), [admission-recovery.md](admission-recovery.md), [debug-login.md](../standards/debug-login.md), [uoa-authority-cutover.md](../standards/uoa-authority-cutover.md), [uoa-directory-events.md](../standards/uoa-directory-events.md).

## 4.1–4.3 Modes, bootstrap & local-only gates

- **Modes (`auth.mode = hosted | selfHosted | local`):** Hosted defaults to `authentication.unlikeotherai.com` (SSO + optional step-up). Login page always remains visible before opening SSO so users can pick app language (`auth.autoRedirectToSso` stays descriptor metadata).
- **Local bootstrap (armed when `users` table is empty and no external SSO provider is enabled):**
  - API mints one in-memory UUID v4 token (15m TTL, timing-safe compare, single-use; requires 1 API replica until bootstrapped).
  - Unauthenticated `GET /api/auth/me` returns `{ data: { bootstrapMode: true, bootstrapUrl: '/admin/bootstrap' } }` only while 0 users exist (401 thereafter).
  - `POST /api/auth/bootstrap` (`{ bootstrapToken, email, displayName, password }`) serializes under a tx-scoped Postgres advisory lock, creates owner + deterministic org/project/team + memberships/board columns/default policies atomically, issues JWT + refresh cookie, clears token. Concurrent loser gets `409 BOOTSTRAP_DISABLED`.
- **Server-enforced `local`-mode gates (`config.mode !== 'local'` refuses before body parse / DB read):**

| Route | Refusal outside `local` | Notes |
|---|---|---|
| `POST /api/auth/session` (password branch) | `403 PASSWORD_AUTH_DISABLED` | SSO `providerId` branch stays open; refuses before account lookup. |
| `POST /api/v1/identity/users` | `403 LOCAL_USER_CREATION_DISABLED` | After owner check; members join via SSO/invite. |
| `POST /api/auth/password` | `403 PASSWORD_AUTH_DISABLED` | Refused before metering. |
| `PATCH /api/v1/identity/users/:id`, `POST .../deactivate\|reactivate`, `POST /api/v1/identity/teams/:id/members`, `POST\|DELETE /api/v1/tasks/projects/:id/members` | `403 LOCAL_MEMBERSHIP_MANAGEMENT_DISABLED` (`membership-mode-gate.ts`) | `ChannelMember`, KB spaces, and dashboard grants stay mutable in all modes; `GET` roster reads stay open; `LAST_OWNER` (`FOR UPDATE`) applies in `local` mode. |

## 4.3b Session JWTs, rotating refresh tokens & UOA rescoping

- **Access JWT (HS256, `NESSIE_AUTH_SECRET`, default `1800`s via `NESSIE_AUTH_TOKEN_TTL`):** Claims `{ sub, org, proj, team, roles, iat, exp }`, sent as `Authorization: Bearer <token>`. Also requires a live unrevoked/unexpired `refresh_tokens` row for Bearer `sid`.
- **Refresh cookie (`nessie_refresh` or `nessie_refresh_<slot>` via `x-nessie-account-slot`, HttpOnly, `SameSite=None; Secure` in prod, `SameSite=Lax` in local):** 256-bit opaque token (SHA-256 stored), default 30d sliding (`NESSIE_AUTH_REFRESH_TOKEN_TTL`).
  - **Rotation:** Atomically consumes token and derives HMAC successor in same `family_id`. **60s lost-response grace** reissues verified live descendant and sets a 60s rotation barrier. Reuse after grace or broken chain revokes the whole family.
  - **Lock order:** Per-family tx advisory lock; user-wide actions (password change, deactivation, user-wide revoke) take per-user lock before sorted family locks.
  - **UOA renewal (`uoa_session_credentials`):** Refresh runs outside tx; must keep exact `subject`, `org`, `team`, `tokenVersion`, and byte-identical `assurance_ref`/ID/deadline/client/connection (cannot create assurance or upgrade legacy no-proof family; transport expiry <= original deadline). Finalization rechecks under row lock and fences predecessor binding.
  - **Revocation (`DELETE /api/auth/session`, public, `204`):** Authentic Bearer revokes exact `{sub, sid}` (even if access TTL expired, ignoring cookie); without usable Bearer, revokes presented refresh cookie's family. Sends no `Clear-Cookie` (avoids racing newer login; cleared on next refresh 401). Browser writes a sign-out marker immediately so nothing auto-renews behind it until explicit sign-in.
  - **Sweep:** Startup + 5m sweep revokes expired rows & erases encrypted UOA creds once upstream or local token expires.
- **Client restore & return-visit snapshot:**
  - Single-flight refresh coordinator handles startup, 401, and 403 recovery.
  - Startup inspects bearer `exp` (`accessTokenTiming`): expired/within-2m leeway refreshes directly without doomed `/me`. Return visits paint immediately from `localStorage` `nessie.admin.session-snapshot` (bound to SHA-256 of origin+slot+bearer, display hint only — never admission; dropped on sign-out/refusal/team change).
  - `useAccessTokenRenewal` + `renewBeforeRequest` renew on tab focus/visibility/online before requests fire. Only explicit refresh `401` clears credentials (`429` pauses slot until `Retry-After`). Production Tauri loads `https://app.nessie.works` (first-party cookie in macOS WebKit).
- **SSO & callback flow (`POST /api/auth/session`):** PKCE code exchange (`{ providerId, code, codeVerifier, redirectUri, browserHandoff?, activeTeamHandoff? }`). Team-addressed deploys deliver codes to `<team>/login?arrive=team` and return `tenantHandoff: { url }` when matching ([team-hosts.md](../standards/team-hosts.md#sign-in-finishes-on-the-teams-address)). Single-flight callback hub handles web `/login`, Tauri `nessie://auth/callback`, and legacy WebView bridges (current iOS/Android sign in natively; [mobile.md](../running-the-apps/mobile.md)).
- **Team switching:**
  - Local/non-UOA: `POST /api/auth/switch-context` `{ organizationId, projectId, teamId }`.
  - UOA no-browser switch: `POST /api/auth/session` `{ teamSession: true, providerId: 'uoa', expectedTeam }` + Bearer uses current family's UOA refresh token via `services/uoa-team-session.ts` without rotating current family; issues new family in same slot. Own team returns `409 TEAM_SESSION_OWN_TEAM` (use `POST /api/auth/uoa/team` rescope). `INTERACTION_REQUIRED` / `TEAM_SWITCH_REAUTH_REQUIRED` opens browser; `TEAM_SWITCH_UNAVAILABLE` / `TEAM_SWITCH_CONFLICT` retries once after 1.5s then falls back.
  - UOA rescope: `POST /api/auth/uoa/team` (`{ organizationId, teamId, browserHandoff? }`); proof-bearing cross-scope gets `403 INTERACTION_REQUIRED` (retains source family) → browser `expectedTeam` reauthorization.
- **Authenticated `expectedTeam` recovery (`POST /api/auth/session` with `providerId: 'uoa'` + Bearer + `expectedTeam`):**
  1. Bearer must be live unrevoked `uoa` session with non-null integer `tokenVersion`.
  2. Exchanged identity must match immutable `sub`, `epoch >= bearer.epoch`, and exact `expectedTeam`.
  3. Pre-billing read fence under user-session lock verifies source org `ProductAccountLink` is `linked` to same `sub` with `epoch <= returned`.
  4. Billing confirm (idempotent network call).
  5. Single recovery tx under external-org + external-team advisory locks: resolve/create target org → conditional `updateMany` (or first-entry create) on target org's `ProductAccountLink` (`epoch <= returned`; 0 rows aborts whole tx) → materialize project/team/channel + bootstrap system agents. Never resolves/creates users by email.
- **1:1 UOA Org → Nessie Organization & UOA authority:**
  - `Organization.externalOrgId` maps 1:1 to UOA org (advisory lock in `external-organization.ts`); `User.uoaSub` is the sole principal key (never match/merge by email).
  - UOA owns memberships, roles, and profiles (`User` with `uoaSub` has NULL local email/name/avatar/password enforced by DB constraint). Bound login/refresh fail closed on missing/unrecognized role claims; never write local membership copies. Billing/delegated calls derive team authority from signed family proof + exact `Team` mapping (`safeFetch`, 0 redirects). Billing `401` on epoch advance triggers 1 single-flight cookie refresh + 1 retry.

## 4.3c Fastify auth middleware & rate limiting

- **Auth `preHandler`:** Skips routes with `{ config: { public: true } }`. Extracts Bearer → verifies JWT (`401 AUTH_REQUIRED` | `TOKEN_EXPIRED` | `TOKEN_INVALID`) → verifies active user (`401 USER_NOT_FOUND`) + live refresh row → attaches `request.actorContext: AuthorizedActionContext` (`{ actor, tenant, actionContext: { requestId } }`).
- **Public routes:** `GET /api/health`, `GET /api/auth/providers`, `GET /api/auth/me` (bootstrap only), `POST /api/auth/bootstrap`, `POST /api/auth/session`, `POST /api/auth/refresh`, `DELETE /api/auth/session`, `GET /api/mcp/oauth/callback`.
- **Rate limiting (`api/src/services/rate-limit.ts`, `api/src/routes/auth-rate-limit.ts`):** Single Postgres-backed fixed-window store (`NESSIE_RATE_LIMIT_*`, IPv6 `/64`, `request.ip` honoring `NESSIE_API_TRUSTED_PROXY_HOPS`, fails open). Global `onRequest` hook runs before body parsing; all `config.public` routes get at least `publicRouteIp` floor plus any tighter route/handler bucket.

## 4.4–4.6 Auth separation, identity truth & UOA rosters/invitations

- **Separation:** User SSO auth is strictly separate from model-provider secret credentials. Frontend uses one canonical auth/session provider fed by `GET /api/auth/me` (`ApiResponse<MeResponse>`).
- **UOA rosters & invitations (`api/src/routes/team-members.ts`, `@nessie/team-admin` `uoa-org-roster.ts`):**
  - Live read (`GET /api/v1/identity/team/members`) joins UOA team detail + org members (display-only, matched by `:uoaSub`, mapped strictly via `Team.externalOrgId`/`externalTeamId` else `404 TEAM_NOT_LINKED`).
  - Invitations hosted by UOA; Nessie creates/lists/resends/revokes/approves/denies (revoke is idempotent; already accepted → `409 INVITATION_ALREADY_ACCEPTED`).
  - Runs in UOA **backend mode** (`org_features.backend_org_management: true` in signed config JWT, domain-hash bearer only — **omit** `X-UOA-Access-Token` completely or UOA returns `401 MISSING_ACCESS_TOKEN`). Because UOA sees no acting user, Nessie's owner/admin gate is the sole mutation authorization. Egress uses `safeFetch` (`maxRedirects: 0`, 10s timeout; 4xx → `TEAM_MEMBERS_REJECTED`, 5xx/net → `502 UOA_DIRECTORY_UNAVAILABLE`, never empty list).
  - Agent `people_search` (`worker/src/run/pa-tools/people.ts`) uses the same `resolveUoaRosterTeam` + `listTeamMembers` seam (60s bounded in-memory cache; joins `User.uoaSub` only for local `userId`; reports errors rather than falling back to local rows).
