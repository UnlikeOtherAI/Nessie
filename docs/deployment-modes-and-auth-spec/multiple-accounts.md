# Multiple signed-in accounts

> Part of [Deployment Modes and Authentication](overview.md). The session
> contract these rules extend — refresh families, rotation, logout — is
> [Authentication](authentication.md) §4.3b.

One browser can hold several Nessie sign-ins at once — a personal and a work
account — and switch between them without signing in again. The avatar menu
lists them with a "+" that adds another, and the team switcher lists every
signed-in account's teams in one list.

- **One refresh cookie per sign-in.** Every sign-in the admin makes (the login
  screen, "Add another account", bootstrap, dev login) mints a fresh random
  *slot* — 16 lowercase hex characters (`AccountSlotSchema`) — and its refresh
  family lives in `nessie_refresh_<slot>`, with the same attributes and
  `/api/auth` path as `nessie_refresh`. A cookie-bearing auth request names its
  sign-in with the `x-nessie-account-slot` header; without it the request is
  about the original `nessie_refresh`, so older clients and every session from
  before slots are unchanged. `api/src/lib/refresh-cookie.ts` is the only
  reader and writer of these names, so login, refresh, team switching and
  logout all honour the header without a line of their own. A malformed header
  is refused with `400 INVALID_ACCOUNT_SLOT` before any route runs.
- **A slot may be cleared; the original cookie may not.** A slot is minted for
  one sign-in and never again, so the server can clear it without any risk of
  erasing a newer login: `DELETE /api/auth/session` clears a named slot once
  that slot's own session is revoked, and `GET /api/auth/accounts` clears a
  named slot whose whole family has ended (a slot presenting a just-rotated
  predecessor of a live family is neither listed nor cleared). The two routes
  that put a new family into an existing slot — team-switch reauthorization and
  a local context switch — leave the previous family live, so a clear keyed on
  a dead family never reaches its replacement. The original cookie keeps its
  rule: logout never clears it.
- **`GET /api/auth/accounts`** lists the accounts the presented cookies prove,
  read without rotating any (`services/signed-in-accounts.ts` over
  `services/signed-in-scope.ts`, which the public landing reads too): per
  sign-in its slot, the profile mirror (`id`, `email`, `displayName`,
  `avatarUrl`), its provider, the team a refresh of it lands on, and the teams
  it reaches — UOA's directory for an SSO session, the local membership tree
  otherwise. It is public because the cookies are the proof, and a present
  Origin must be one the deployment serves. Nothing new is stored anywhere:
  identity stays UOA's, the directory is the bounded cache `GET /api/auth/me`
  reads, and a browser shows at most `MAX_SIGNED_IN_ACCOUNTS` (6) sign-ins.
- **Switching** is `POST /api/auth/refresh` naming the target slot, queued
  through the one session coordinator like every other session change. The
  applied payload carries its slot, which becomes the tab's current one and is
  stored beside — and bound to — the bearer (`nessie.admin.account-slot`), so
  another tab's later token never reloads against this tab's slot. A signed-out
  tab keeps its ended sign-in's slot, so a reload retries that sign-in and
  stops rather than waking the original cookie as whoever it holds. A slot that
  has ended answers `401` and is cleared; the current account is untouched.
- **Adding an account** is the ordinary PKCE flow with `prompt=select_account`
  on `GET /api/auth/providers/:providerId/authorize`. UOA forwards it from its
  hosted `GET /auth` to Google, which then shows its account chooser instead of
  silently reusing the Google account the browser is signed into; an OIDC
  provider receives the standard value as-is. The pending intent carries
  `addAccount` (never beside a `targetTeam`), and its callback signs the new
  account in beside the current one. A cancelled or failed add leaves the
  current account where it was; a completed one opens at `/channels`.
- **A sign-in never ends another sign-in.** When the provider's chooser picks
  an account that is already here, or somebody signs in again on another
  team's address, the earlier sign-in stays: a tab on another address may be
  using it, and revoking it there sent people back through the sign-in pages.
  Every list shows a person once (`distinctSignedInAccounts`,
  `otherSignedInAccounts`). The earlier one ends when its own family does, or
  when that person signs out.
- **Signing out** of one of several accounts continues as the next one, and
  ends every sign-in that person holds on this device (`endOtherSignInsOf`):
  each is marked signed out and revoked by its own cookie, so none of them is
  offered again as still signed in. Its
  push registrations are removed with its own bearer while it still has one,
  the next account is applied like any switch, and only then is the ended
  session revoked, by its own bearer in its own slot. Alone, it is the terminal
  logout above. Either way the slot is first marked signed out on this device
  (`nessie.admin.signed-out-slots`): a revocation that never lands — offline, a
  dropped response — would otherwise bring the account back as a one-click row,
  so a marked slot is hidden from every list, a marked named slot the server
  still lists is revoked again on the next read, and the mark is dropped once
  the server stops listing it.
- **The sign-in screen** offers the accounts still signed in on this device
  ("Continue as …") when the current one has ended. A tenant's own address
  offers the same list, for the sign-ins that belong to its organisation, to
  somebody signed out there
  ([team hosts](../standards/team-hosts.md#sign-in-starts-on-the-address-a-person-opened)); and
  `/login?intent=add-account` adds an account where "+" cannot open a single
  SSO provider directly — several providers, or a local install's passwords.
- **A sign-in belongs to one app.** Where a deployment has a family address,
  both apps reach the API's one set of cookies, but a sign-in made at the
  family address is not signed in at a work address and the reverse:
  `POST /api/auth/refresh` answers another app's cookie as absent, without
  rotating, revoking or clearing it, `GET /api/auth/accounts` leaves it out,
  and every account it lists names only its own app's teams
  ([two apps](../standards/two-apps.md)).
- **Only the current account is live.** Realtime, notifications and push follow
  it: the web push service worker renders pushes only for the active user, and
  the native shell re-registers its device for the account it switched to. A
  team host (`<team>.<org>.<base>`) switches teams within the current account;
  opening a bare team host does not choose another account, and a signed-out
  one waits for Continue before it uses a sign-in the browser holds. Homepage team links
  carry the exact account selection through the canonical entry before opening
  the tenant, including when neither origin has stored account selection.
  An explicit browser team switch and a canonical sign-in return carry the
  chosen sign-in to a new origin through a 60-second server-issued fragment
  proof. Redemption requires that exact sign-in's existing HttpOnly API cookie
  and live refresh family; it never selects an account by directory order or
  an unsigned URL slot. A failed proof leaves destination content signed out
  and prevents restoration of an unrelated account previously stored there.
  See [team hostnames](../standards/team-hosts.md#the-selected-sign-in-follows-a-browser-across-origins).
- **Retrying a team authorization** after refusal or cancellation requires
  another explicit action. The browser remembers only the provider and exact
  organization/team in `sessionStorage`, separately from the pending PKCE
  record. A later attempt for that same provider and target sends
  `prompt=select_account`, allowing the person to leave a wrong provider account.
  This changes provider presentation only: the original source bearer, cookie
  slot, expected subject and exact team checks still govern admission. A
  successful matching authorization clears the retry marker; an unrelated
  target or provider does not inherit it. A stale or mismatched callback cannot
  write it. Cancellation preserves the source session and does not relaunch
  authorization, including after reload.
- **Opening a selected team** has one waiting surface, the entry stage
  (the team's name and picture and “Opening your team…” once a wait knows them;
  [team hostnames](../standards/team-hosts.md#one-waiting-surface)),
  from the static first paint in `index.html` through the provider callback on
  `/login`, canonical entry, the incoming tenant handoff and the shell's own
  loading state. The app stays unmounted until admission finishes. A known
  incoming handoff hides Sign in while it is active; the existing 30-second
  timeout still offers recovery. An exchange or switcher pick that answers a
  verified `tenantHandoff` leaves for the team address directly, and the
  redeemed proof's `tenantTeam` answers the destination's team read
  ([team hosts](../standards/team-hosts.md#the-selected-sign-in-follows-a-browser-across-origins)).
  A sign-in form carrying a team `return` is shown at once; only leaving for it
  waits on its validation.
- **Another tab's session change invalidates this tab's content immediately.**
  The bearer in browser storage signals that a sign-in, account or team changed;
  it is not a team grant. The receiving tab stops old-team reads and hides its
  old selection while `GET /api/auth/me` verifies the replacement bearer. Only
  that server response supplies the displayed team and reopens its content —
  never the session snapshot, which another tab's bearer cannot match (it is
  bound to the bearer, slot and origin it was read with). An account switch
  replaces the snapshot with the new sign-in's own, and signing out clears it.
  An expired replacement may make one refresh in its token-bound account slot;
  an unavailable server leaves the old content hidden and retries. A late
  old-team read or session mutation cannot republish after this fence. Tabs
  using the same refresh-cookie slot therefore follow its verified successor
  team, while every server read still applies the selected-team predicate.
  A newly opened tab starts from the browser's current shared session; an
  existing deep link does not silently switch teams from a resource ID. If
  that session selects another team, the person must explicitly switch back
  before the original team's private resource becomes available.
