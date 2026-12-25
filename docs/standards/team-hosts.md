# Organisation subdomains and team paths

**Scope:** Tenant host routing (`https://<org>.nessie.works/<team>/<screen>`), single API origin, browser handoffs, direct team sign-in, family `/app` host, edge DNS/TLS/Caddy `ask` gate, waiting stage, landing team selector, invitation/tenant continuity.
**Gate:** `api/test/cors-origin.test.ts`; `api/test/family-address.test.ts`; `api/test/uoa-family-sign-in-theme.test.ts`; `admin/test/entry-stage-ownership.test.ts`; `infrastructure/edge/tenant-hosts-probe.sh`; [tenant-paths.md](../testing/tenant-paths.md).

## The shape

| Address | Purpose |
| --- | --- |
| `https://nessie.works` / `/login` | Public homepage, signed-in tiles, shared login & no-team OAuth callback |
| `https://acme.nessie.works` | Org portal (signed out: mark + Sign in; signed in: caller's teams; 1 team auto-redirects) |
| `https://acme.nessie.works/design/login?code=…` | Direct UOA callback for team `design` |
| `https://acme.nessie.works/design/channels` · `/admin/teams` | Team screens (path never collides with screen name, e.g. `/projects/projects`) |
| `https://api.nessie.works` | Single API & auth origin |

- Local installs without `NESSIE_TEAM_HOST_BASE_DOMAIN` keep existing routes. Shared entry restores session, resolves active team's verified address, and redirects there.

## UOA owns the labels; the product owns the domain

- Nessie stores no org/team slugs; `NESSIE_TEAM_HOST_BASE_DOMAIN` selects product domain. Directory labels alone never prove routability — `/api/hosts/address` must resolve via UOA's product-scoped lookup (recognizes active orgs founded under other client domains for recognized products; refuses ambiguous slugs in both directions).
- Reserved static root names (sync `api/src/services/tenant-host-address.ts` with nginx): `api`, `assets`, `admin-assets`, `healthz`, `licenses` (UOA reserves `api` and `assets` only; teams using the others lack path addresses).

## Resolution is a lookup, never an authorization

- `GET /api/hosts/resolve?host=` (anonymous; stale bearer cannot block): branding + tenant-addressing flag + shared sign-in origin.
- Restoration receiving `403 UOA_SESSION_REQUIRED` or `SSO_TEAM_REAUTH_REQUIRED` settles signed out immediately (Sign in preserves full original URL); unknown refusals, network errors, `429`, `5xx` stay retryable (failed explicit switch keeps source session). Check taking 12s offers Try again (+ Sign in where available); never clears session or mounts previous team content while pending.
- `GET /api/hosts/team?host=acme.nessie.works&team=design` (authenticated): returns IDs only for held team (missing and unheld indistinguishable; without `team`, returns caller's sole team in org). Switch rechecks membership.
- Browser callers always request `/api/hosts/address?teamId=…&shape=path` (legacy hostname shape kept readable for cached clients; never emitted for new links). Outages → `503 UOA_AUTHORIZATION_UNAVAILABLE`; missing address → `200 { url: null }`.
- `GET /api/hosts/team` and `GET /api/hosts/address` reuse request's exact UOA `/org/me` answer via identity-bound HTTP read scope (retired at response end; POST/handoff never reuse).

## The address bar follows the switch — in a browser only

- `AuthSessionProvider` mounts above `TenantRouterBootstrap` (`AppProvider.tsx`), running `/api/auth/me`, snapshot paint, or renewal in parallel with `/api/hosts/resolve` (30s retry bound). `/api/hosts/resolve` and `/api/v1/identity/organizations/current` live in session QueryClient (`providers/session-query-client.ts`), fetched once per document. `TenantHostGate` holds content until session and address agree (fails closed). Incoming handoff cleans fragment via `history.replaceState` before router exists.
- `GET /api/hosts/team` fires parallel to `/api/auth/me` on `createSessionReadClient` (not aborted by content generation; dropped on session boundaries). Seeded hint (`localStorage` `nessie.admin.tenant-teams`, `admin/src/lib/tenant-team-storage.ts`, 30d per `(origin, teamPath, person)`, cleared with bearer; [authentication.md](../deployment-modes-and-auth-spec/authentication.md)): never caches "no team", forgotten on failure, never overwrites existing cache entry (e.g. redeemed handoff `tenantTeam`).
- `tenant-navigation.ts`: single document-navigation policy (switches, invites, team creation; different team path replaces document even on same origin; address reads use post-switch bearer; focus reclaims tab's own team without background ping-pong). Router links stay relative; raw/copied/subscription/popup URLs use `appDocumentPath`; captured routes use `appRoutePath`. Browser push registers one worker scope per team path (logout/account change fences all on org origin).

### The selected sign-in follows a browser across origins

- Single mint/verify service: `api/src/services/browser-handoff.ts` (signed 60s fragment proof preserving path/query/anchor; client removes fragment before redemption; API checks exact `Origin` + cookie possession before UOA renewal; rejected proof never falls back to unrelated saved account; `429` honors `Retry-After` then mints fresh proof; [tenant-session-handoff.md](../testing/tenant-session-handoff.md)).
- `POST /api/auth/session` accepts `browserHandoff: { targetUrl }` → returns `tenantHandoff: { url }` if UOA live directory holds target (wins over `activeTeamHandoff`; unheld/malformed/foreign/unavailable/non-UOA omits field without failing login) and `activeTeamHandoff: true` (shared entry landing on `/channels` only; omitted on no address / no tenant base domain / non-UOA).
- `POST /api/auth/uoa/team` accepts `browserHandoff: true` → returns `tenantHandoff` for switched team's `/channels` bound to rotated session (used by `useTeamSelect` and `OrgPortal` inside `TeamOpeningProvider`, above appearance/content remounts).
- Proof carries `team` (absent for portal/origin-only) and optional `teamPath` (exact prefix, `""` for root, `null` for team hostname). `POST /api/auth/refresh` returns `tenantTeam: { externalOrgId, externalTeamId }` + `tenantTeamPath`; client seeds `tenantHostKeys.team(hostname, teamPath)` only when prefix matches incoming path (never from mutable router state or origin-only/landing proofs).
- Browser (`admin/src/lib/browser-handoff.ts`): callback completes on `/login` (`LoginRoute` holds waiting card while `?code=`/`?error=`). Departures use `useEntryDeparture` (`admin/src/providers/EntryStageProvider.tsx`): waiting card stays until navigation leaves (no shell remount/focus switch; after 8s offers Try again — never hands document back on clock; bfcache restore resumes). On `/login?return=…`, form renders immediately while validation runs in background.

### Sign-in starts on the address a person opened

- `TenantEntrySignIn` (`TeamHostSignIn`, signed-out `OrgPortal`) reads `GET /api/auth/accounts` before rendering either view:
  1. Already signed in to this org: renders `SignedInAccountsChooser` (`signedInAccountsOf`; [multiple-accounts.md](../deployment-modes-and-auth-spec/multiple-accounts.md)) — Continue performs slot refresh without provider round trip or signing out other tabs. **Add another account** requests `prompt=select_account`.
  2. Otherwise (`admin/src/lib/tenant-entry-sign-in.ts`): launches provider directly with registered `teamSignIn.redirectUri`, `login_flow.organization_id`, and `team_hint` (hint grants nothing); pending copy carries current address (too long → landing); clears own pending record on arrival; Back won't leave tenant address as pending return; sends `prompt=select_account` if holding another org's sign-in.
- Falls back to shared entry only when: multiple providers or no team arrival, native shell, API-refused session, accounts read failed, launch failed, timeout screen, Choose/create team, or refused switch re-auth.

### Sign-in finishes on the team's address

- Signed config declares `login_flow.team_redirect` (`uoaTeamSignIn` in `api/src/services/uoa-auth.ts`) only when team addresses enabled and registered redirect is `/login` on team base domain: `redirect_url` = `https://<base>/login?arrive=team`, `template` = `https://{org}.<base>/{team}/login`. No-team sign-ins (or older UOA) answer on `redirect_url`.
- `startExternalSignIn` uses `AuthProviderDescriptor.teamSignIn` (`GET /api/auth/providers`) only for ordinary browser sign-in (`teamArrivalOf`: no added account, reauth, invite, org sign-in link, or shared-origin return).
- Portable round-trip cookie (`admin/src/lib/portable-sign-in.ts`): `__Secure-nessie_signin_<state>` on base domain, 10 min, `Secure`, `SameSite=Lax`, one per `state` (PKCE verifier, staged language, validated tenant return; removed on arrival; launch aborts if cookie cannot be written; code never rides in cookie).
- Arrival `<team>/login?code=…&state=…` with copy = incoming entry `sign-in` (`readIncomingTenantSession`): cleans URL first, wakes no saved account, exchanges via `POST /api/auth/session` with arrival URL as `redirectUri` (`ensureExchangeRedirectUrl` accepts registered URL or exact template shape), returns `tenantTeam` + `tenantTeamPath` (`teamArrival` in `api/src/routes/auth-browser-handoff.ts`). Orphan code without copy dropped (`discardOrphanTeamArrival`). Waiting card shows org name, then team name once exchange answers (`AppearancePending`).

### Teams without a verified address

- Keep tile visible with `href: null` + "Address unavailable" (never link to shared app; ambiguous org slug resolved in UOA). Portal keeps list + address error. Completed in-app switch with no address exits to homepage.

### Installed native shells

- Keep pinned frontend origin + in-app routes; no browser team addresses or cookie handoffs. Phone unmatched route waits for session restoration (signed out → Channels/login; signed in → missing page). Hosted `/app` shells resolve address before router starts. Installed Nessie Family opens family teams only; installed Nessie opens work teams only (menus filter teams + invites incl. other accounts; auto-switches mismatched restored session before drawing content). `NESSIE_NATIVE_ADMIN_PUBLIC_URL` separates recovery onto pinned origin (strips team prefix).

## Shared browser entry hosting

- Apex nginx proxies login, authenticated routes, and public forms to admin container; marketing stays at homepage. Admin assets live under `/admin-assets/` (website uses `/assets/`); admin keeps own CSP. Build freshness fetches current document.
- Compose sets `NESSIE_ADMIN_PUBLIC_URL=https://nessie.works` and `UOA_REDIRECT_URL=https://nessie.works/login` (API + worker). Apex + legacy native origin join credentialed CORS allowlist.

## A family has no address of its own

- Every family lives at `NESSIE_FAMILY_ORIGIN` (`https://family.nessie.works`), website at root and admin at `/app` (`INTERFACE_APP_BASE_PATH`, `@nessie/schemas`; routed by `infrastructure/docker/web-nginx.conf`). Never `<family>.<base>` or team path ([team-model/family.md](team-model/family.md)).
- `POST /api/v1/identity/teams/organizations` with `interface: "family"` generates label `family-` + 20 random base32 chars (`generated-organisation-address.ts`, 100 bits, never chosen/stored/shown/served); sending `slug` → `400 ADDRESS_NOT_CHOSEN`.
- `organisationHasTenantHost` / `teamHasTenantHost` (`api/src/services/team-app-address.ts`): `/api/hosts/tls-check` → `404`; `/api/hosts/resolve` → `{ kind: null }`; `/api/hosts/team` → `team: null`; `/api/hosts/address?orgId=` → `url: null`; handoff targeting family host = unavailable. `family` is in `PRODUCT_RESERVED_LABELS`.
- `resolveTeamAppUrl` returns `<family origin>/app` (or `null` without `NESSIE_FAMILY_ORIGIN`) for `/api/hosts/address`, `issueTeamAddressHandoff`, and landing tiles.
- `/api/hosts/resolve` returns `interfaceApp: { interface: "family", basePath: "/app" }` + `signInOrigin: <family origin>` (exact hostname match). Bootstrap sets router basename `/app` (sw scope `/app/`, manifest `/family.webmanifest`). Family host is NOT shared entry (no `activeTeamHandoff`; `HostedBrowserEntry` redirects work sessions out and `nessie.works` redirects family sessions in).
- Exact origin matching (no suffix): family origin joins CORS/stream allowlists; `<family origin>/app/login` joins `redirect_urls` (`api/test/family-address.test.ts`).
- Family website sign-up: `/app/login?launch=sso&intent=family&family=…&adults=…&children=…&help=…` stored in `sessionStorage` (`nessie.admin.family-sign-up`, `admin/src/lib/family-sign-up.ts`, never cookie); returns to `/login?intent=family`. Only a tab-launched sign-in (`launched`) auto-creates family and opens `/setup`; already-signed-in visitors must press **Create family**. `firstSignIn` with no doorway asks "What will you use Nessie for?" on `/login?intent=choose-use` (installed apps skip via `nativeTeamInterface`).
- Edge: Caddy `family.nessie.works` uses `tls force_automate { key_type p256 }` ([runbook](../deployment/team-hosts.md#the-family-address)); nginx routes `/app*`, `/admin-assets/`, `/illustrations/`, `/family/`, admin scripts/manifest/icons to admin.
- Family doorway (`admin/src/lib/sign-in-brand.ts`, `admin/src/lib/interface-app.ts`, `admin/public/family.webmanifest`): family logo, `family-sign-in` catalog, 2 family languages, no work teams/download/docs links.
- Hosted UOA sign-in theme (`api/src/services/uoa-sign-in-theme.ts`, `api/test/uoa-family-sign-in-theme.test.ts`): `signInInterfaceOf` inspects exact redirect (`<family origin>/app/login` or `nessie-family://auth/callback`) only — visitor `theme` param ignored for family. Uses `/brand/family/icon.png` (served by API from `admin/public/family/logo/icon-512.png`), `FAMILY_SIGN_IN_COLORS` (`--family-*`), `themedConfigUrl` (`?interface=family`, accepted by `ensureStoredConfigUrl`).

## Existing edge compatibility & hostname matching

- Legacy two-label hostnames (`*.*.nessie.works`) remain admitted for installed/cached clients (new browser links emit one org label only).
- **Never use `endsWith`:** `server-origin-policy.ts` and resolve route split on dots and require **1 or 2** legal DNS labels before base domain, `https`, no explicit port (`api/test/cors-origin.test.ts`).

## The edge: DNS is free, certificates are automatic

- **DNS:** Cloudflare authoritative DNS serves single `*.nessie.works` A record at any depth (re-verify if DNS provider changes).
- **Caddy wildcards:** Separate `*.nessie.works` (orgs) and `*.*.nessie.works` (teams) blocks with `tls { on_demand }` (Caddy matches one label per wildcard).
- **Mandatory stanza for every product one-label host** (`api`, `app`, `www`, `family`, any new host + add to `PRODUCT_RESERVED_LABELS`):

```caddy
tls force_automate {
	key_type p256
}
```

| Stanza | Reload | Cold start | Restart |
| --- | --- | --- | --- |
| nothing / `tls { key_type p256 }` alone | fails | fails | fails |
| `tls force_automate` alone | works | fails | **fails** |
| both | works | works | works |

- Run `infrastructure/edge/tenant-hosts-probe.sh` (`--without-own-policy` reproduces outage) before upgrading `caddy:2-alpine`.
- **`GET /api/hosts/tls-check` (never `/api/hosts/resolve`):** Verifies org for 1 label and **team** for 2 labels; refuses `PRODUCT_RESERVED_LABELS` in `parseTenantHost` before calling UOA; returns `204` or bare `404` only (all exceptions/UOA outages → `404`, never `500` oracle).
- **Auth header:** `X-Nessie-TLS-Check-Key` = `NESSIE_TLS_CHECK_KEY` (**never query string**, which leaks into request logs). Unset key refuses everything.
- **Shared global `on_demand_tls.ask` dispatcher:** Loopback Caddy block routes by `domain` (case-insensitive, tolerates trailing dot; explicit apex refusal), forwards key on Nessie branch only with `dial_timeout` + `response_header_timeout`, forwards all non-Nessie domains to the co-hosted product's endpoint.
- **Open gap (issuance rate):** Real team/org creation can still exhaust Let's Encrypt ~50 certs/week/domain (DNS-01 wildcard requires custom Caddy build; Caddy global limiter would throttle co-hosted product).

## The tenant's address is the tenant's brand

- Org portals, signed-out team entry, and unavailable states render org name/logo on `SignInSurface` (missing/broken logo → Loch Ness mark; team choices use team image; waiting/refusal use `EntryCard`; public resolve reveals no team names/IDs; shared login stays neutral; explicit user theme wins). Portal switch failures sit above appearance remounts (scoped to account + org).

## One waiting surface

- Single owner: `EntryStageProvider` / `EntryStageSurface` (`admin/src/providers/EntryStageProvider.tsx`, `admin/src/components/overlays/EntryStageSurface.tsx`) mounted above host lookup, appearance boundary, tenant gate, and shell ([overlays.md](../navigation/overlays.md#the-entry-stage)). Non-ready gates render `EntryHold` (draw nothing). `admin/test/entry-stage-ownership.test.ts` blocks duplicate waiting cards or unguarded departures.
- One fixed shape (picture + name + 1 status line; mirrored in `index.html`) and neutral white startup palette until entry finishes ([startup-appearance.md](../testing/startup-appearance.md)). Names the team from person's directory (never org stand-in; locks first name until fade-out; signed-out visitors never learn team name). "Opening your team…" shown/announced only below appearance boundary. Covered app is inert (`TeamOpeningOverlay.tsx` owns focus for picked team, closes on recovery actions; desktop window frame wraps stage).
- Deadlines: appearance/tenant checks `12s` (host lookup `30s`); confirmed sign-out opens login immediately; other waits/handoffs offer retry at `8s` (hides progress bar + status text). On ordinary origin/native shell, Sign in can retire unanswered ambient startup (fences renewal, clears local bearer/queries, preserves remote accounts; disallowed on incoming handoffs).
- Retry semantics: callback Try again strips spent code; handoff departure retry mints fresh proof for exact destination (checks live user/session/team/slot pre- & post-renewal; account retirement/Back/newer departure fence late results). Incoming-entry retry cancels pending transport in-document (honors `Retry-After`, keeps ambient fenced, covers lookup/body reads; invalid/expired proof falls back to sign-in; `30s` gate refusal keeps recovery owner). User/slot change retires stage/name/image/departure (same-account team switches keep continuity).

## The landing lists the teams you are signed into

- `GET /api/auth/landing-teams` admits only configured `NESSIE_LANDING_ORIGIN` origins (exact echo, credentials, `Vary: Origin, Cookie`); reads all live refresh sessions without rotating (dedups by team, active first; returns label, org name, avatar, active flag, nullable verified destination, nullable `entryHref`).
- Homepage follows `entryHref` (purpose-signed fragment selector binding slot, refresh family, session, person, epoch, destination, target team; NOT a credential — redemption needs family's HttpOnly cookie, live proof, current membership/address; usable after rotation, never crosses families; deadline ≤ local/upstream/proof deadlines; withholds saved accounts until admitted; cleans fragment before redeem; never carries tokens/assurance ref).
- `/login` on landing origin reuses `fetchLandingTeams` / `SignedInTeamsList` (`packages/sign-in-surface`, gated by `canReadLandingTeams` in `admin/src/facades/auth/landing-teams.ts`: skipped on native/local/enterprise, ambient-refresh fence / signed-out slot, org sign-in link, invite, team choice, or API-refused sign-in).

## Local development and verification

- Worktree fixed API/admin ports (default `5454`/`5455`), `NESSIE_TEAM_HOST_BASE_DOMAIN` unset locally; `http://acme.localhost:<admin port>/design/channels` exercises path routing. Run [tenant-paths.md](../testing/tenant-paths.md) + handoff journey headless (UI suites stay outside CI).

## Organisation continuity through hosted sign-in

- Email invites use `login_flow.invitation_return_target` (`uoa_invite_org`, `uoa_invite_team`): `LoginRoute` holds through restoration + switch/exact-target reauth (old tenant return cannot override; signed-out preserves in PKCE return state; Back keeps for retry; survives appearance remount until router mounts; requires both UOA + Nessie deployed).
- Tenant return resolves stable UOA org ID anonymously at SSO launch; sends `login_flow.organization_id` in authorize + exchange signed config URL (multi-team org + team addresses; Nessie refuses code selecting a different org; canonical login stays unscoped; enterprise intents keep exact config).
- Empty authenticated portal offers **Choose or create a team** (`/login?intent=choose-team&return=…`: keeps tenant org, suppresses auto-restore of old team until UOA sign-in completes).
- Targeted reauthorization pins source account's stable user reference in pending PKCE state (never authorize param/credential; checked inside session mutation queue before code exchange; switching accounts mid-flight cannot hijack callback; only matching attempt clears state; orphan callback shows expired sign-in notice and returns to login).
