# Organisation subdomains and team paths

The browser address is `https://<organisation>.nessie.works/<team>/<screen>`.
The organisation owns the subdomain; the team owns the first path segment.
Every browser still calls the single API at `https://api.nessie.works`.
There are no tenant API deployments or per-tenant frontend builds.

## The shape

| Address | Purpose |
| --- | --- |
| `https://nessie.works` | Public homepage and signed-in team tiles |
| `https://nessie.works/login` | Shared browser sign-in, and the OAuth callback for a sign-in that resolves no team |
| `https://acme.nessie.works/design/login?code=…` | Where UOA delivers a completed sign-in for the Design team |
| `https://acme.nessie.works` | Acme's organisation portal |
| `https://acme.nessie.works/design/channels` | Design team's channels |
| `https://acme.nessie.works/design/admin/teams` | Design team's administration |
| `https://api.nessie.works` | The single API, including authentication |

An organisation root shows its mark and sign-in action when signed out. Signed
in, it lists only the caller's teams in that organisation. A caller with exactly
one team goes directly to that team's path. The path stays the same when another
team is added. A team called `projects` opens Projects at `/projects/projects`;
screen names never compete with team names.

Browser entry on the shared host restores the session, resolves the active
team's verified address and carries the requested screen to that address.
It cannot become a second home for a hosted team. Local installations without
`NESSIE_TEAM_HOST_BASE_DOMAIN` retain their existing routes.

## UOA owns the labels; the product owns the domain

Nessie stores no organisation or team slugs. UOA owns names, labels, membership
and invitations; the product keeps stable UOA references and product data only.
`NESSIE_TEAM_HOST_BASE_DOMAIN` selects the product's domain.

Directory labels alone do not prove that this deployment can serve an address.
The UOA product-scoped lookup used by `/api/hosts/address` must resolve it.
UOA uses the same server-owned product policy for address resolution and sign-in:
recognized products can resolve active organisations founded under other client
domains; ordinary clients remain domain-scoped. UOA refuses ambiguous organisation
labels in both directions, including links requested by stable id. Never invent a
hostname from the directory or copy its hierarchy locally to get around a refusal.

Static root names `api`, `assets`, `admin-assets`, `healthz` and `licenses`
cannot be team paths. Other static filenames contain dots, which slugs cannot.
Keep this set in `api/src/services/tenant-host-address.ts` aligned with nginx.

## Resolution is a lookup, never an authorization

`GET /api/hosts/resolve?host=` is anonymous and supplies organisation branding.
A stale bearer cannot block it. Shared hosts also report whether tenant
addressing is enabled and where shared sign-in lives.

A delivered `403 UOA_SESSION_REQUIRED` or `SSO_TEAM_REAUTH_REQUIRED` during
session restoration requires interactive sign-in. The client settles as signed
out instead of retrying the cookie as an outage. The Sign in doorway preserves
the complete original URL through shared sign-in and handoff. Unknown refusals,
network failures, `429` and `5xx` remain retryable; a failed explicit team switch
retains its source session.

A known tenant shows progress while it checks a session or admits it to a
team. A refusal that requires sign-in opens the sign-in screen. If the check
takes 12 seconds, the recovery screen offers Try again and, where available,
Sign in. An incoming handoff has its own retry during redemption. Automatic restoration continues, including
`Retry-After`; displaying the action does not clear a session or start
authorization. Choosing it uses the same shared sign-in and original-URL return
as a signed-out visit. No previous team content mounts while admission is
pending.

`GET /api/hosts/team?host=acme.nessie.works&team=design` is authenticated and
returns IDs only for a team the exact caller currently holds. Missing and
unheld teams are indistinguishable. Without `team`, the read identifies the
caller's sole team in the organisation, if any. The ensuing session switch
rechecks membership. Hostnames and path segments never confer access.

Every current browser caller requests `/api/hosts/address?teamId=…&shape=path`.
The returned address is stable for all members, independent of how many teams
they hold. The older hostname shape remains readable for cached clients during
the migration; new browser links never emit it.

## The address bar follows the switch — in a browser only

`TenantRouterBootstrap` resolves the host before creating React Router with
the selected team as its basename. Only the router waits for it:
`AuthSessionProvider` mounts above the bootstrap (`AppProvider.tsx`), so the
session's startup `/api/auth/me`, snapshot paint or renewal runs in parallel
with `/api/hosts/resolve`; an incoming handoff consumed before the router
exists cleans the address with `history.replaceState`. `/api/hosts/resolve`
and `/api/v1/identity/organizations/current` live in the session's QueryClient
(`providers/session-query-client.ts`), never in a team generation's own, so
each is fetched once per document. `TenantHostGate` holds content until the
session and address agree. Missing membership, failed switches and unavailable
lookups fail closed. A stalled public read offers retry after 30 seconds.

The two answers it waits on are asked in parallel, not in turn. `GET
/api/hosts/team` runs as soon as a bearer worth sending exists — beside
`/api/auth/me`, never after it; an expired bearer waits for its renewal — on
the session's own client (`createSessionReadClient`), so the content
generation `/me` activates does not abort it; every session boundary still
drops its answer. A named team the address opened is remembered per (origin,
team path, person) in `localStorage` (`nessie.admin.tenant-teams`,
`admin/src/lib/tenant-team-storage.ts`, 30 days, cleared with the bearer) and
seeded into `tenantHostKeys.team(...)` once the person is known — from `/me`,
or on a return visit from the session snapshot
([authentication](../deployment-modes-and-auth-spec/authentication.md)). A
return visit to the same address therefore mounts with neither read answered;
both still run behind it, and their answers replace the seeds. The seed is a
hint, never a verdict: a "no team" answer is never remembered, a failed read
forgets the entry and is treated as today (unavailable, never a verified
absence), and a seed never overwrites an answer already in the cache, such as
a redeemed handoff's `tenantTeam`.

`tenant-navigation.ts` is the single document-navigation policy. Team switches,
invitation acceptance and team creation use it. A different team path replaces
the document even when the organisation origin stays the same. Address reads
use the bearer produced by the completed switch, never the previous client.
On focus, a tab whose session another team tab replaced reclaims its own team;
background tabs cannot repeatedly switch each other back.

Router links remain relative to the app. Raw browser links, copied conversation
and document URLs, subscription links and popup entry use `appDocumentPath`.
Captured routes use `appRoutePath` so redirects do not double the prefix.
Browser push registers one worker scope per team path. Each worker's notification
and call links retain that path; logout/account changes fence all registrations
on the organisation origin. API requests retain the configured API base.

### The selected sign-in follows a browser across origins

Origin-local storage cannot select another origin's named refresh cookie.
`prepareTenantDocumentNavigation` requests a signed, 60-second handoff using
the current bearer and selected cookie slot. The API verifies the human,
session, family, revocation generation, permitted destination and live tenant
membership. It persists no duplicate identity or organisation structure.

The proof travels in a fragment, preserving the path, query and original anchor.
The router removes it before redemption. The API checks exact Origin and cookie
possession before ordinary UOA renewal. A rejected proof cannot fall back to an
unrelated saved account. A 429 honors Retry-After, then obtains a fresh proof.
See [the handoff verification guide](../testing/tenant-session-handoff.md).

The sign-in chain carries its destination, so a browser does not spend an
admitted request learning what the server already knows. One service
(`api/src/services/browser-handoff.ts`) verifies and mints every proof:

- `POST /api/auth/session` takes `browserHandoff: { targetUrl }`. When the UOA
  exchange's live directory holds what the address names — a team host, a team
  path on an organisation's address, an organisation root that is the person's
  sole team there, or a root with several teams (the portal) — the response
  carries `tenantHandoff: { url }`, the target with its proof fragment, bound to
  the family the exchange just issued. Anything else (an unheld, malformed or
  foreign target, UOA unavailable, a non-UOA sign-in) leaves the field out and
  the client takes its existing path; the sign-in itself never fails over it.
- `POST /api/auth/session` also takes `activeTeamHandoff: true`, for a browser
  that names no address: the shared entry, which never keeps a signed-in
  browser. The response carries `tenantHandoff` for the path address, on
  `/channels`, of the team the exchange signed into; the exchange is UOA's
  proof that the team is held, as a completed switch is. `browserHandoff` wins
  when both are sent, and an unheld named address is never replaced by the
  active team. A team with no address, a deployment without team addresses and
  a non-UOA sign-in answer nothing.
- `POST /api/auth/uoa/team` takes `browserHandoff: true` and answers
  `tenantHandoff` for the switched team's path address on `/channels`, bound to
  the session the switch rotated. A team with no address answers nothing.
- The proof names the team it was verified for (`team`, absent for a portal or
  an origin-only request on an organisation's address). Redeeming it, or a
  landing entry, through `POST /api/auth/refresh` answers
  `tenantTeam: { externalOrgId, externalTeamId }`. A direct handoff also signs
  `teamPath` and returns it as `tenantTeamPath`: the exact organisation-path
  prefix, an empty string for its root, or `null` for a team-specific hostname.
  Only a hint matching the incoming path seeds the tenant's team
  read instead of a second `GET /api/hosts/team`. Admission on the tenant is
  unchanged: the app still renders only once the session is on that team.
  The seed is keyed from the signed prefix, not the router's mutable bootstrap
  state. Missing bindings and a changed path use ordinary `/api/hosts/team`
  resolution. Origin-only proofs and canonical landing entries cannot seed an
  unrelated organisation path.

The browser side (`admin/src/lib/browser-handoff.ts`):

- The callback completes on `/login` itself. `LoginRoute` holds the waiting card
  instead of the form while `?code=` or `?error=` is in the address; there is no
  separate completion route. When a validated tenant return is stored and the
  browser is not a native shell, the exchange (ordinary or targeted) sends it as
  `browserHandoff.targetUrl`. A `tenantHandoff` on that target's origin is
  followed at once, replacing the spent callback URL in history; the return is
  forgotten first. The session need not already be on the target team: the
  destination's `TenantHostGate` switches as it does for any arrival. Without
  the field, `TenantReturnHandoff`'s leaving step runs as before.
- With no stored return, a sign-in on the shared entry that lands on the team
  landing (`/channels`) sends `activeTeamHandoff: true` and follows the answer
  the same way, onto a host under the deployment's team domain only. The
  shared entry routes nothing and mounts no shell in between. An added
  account, an invitation return and any other arrival path do not ask; without
  an answer the browser routes to its arrival path and `HostedBrowserEntry`
  forwards it with `/api/hosts/address` and `/api/auth/tenant-handoff`.
- A switcher pick (`useTeamSelect`) and a pick on an organisation's root
  (`OrgPortal`) send `browserHandoff: true` and land on the returned URL,
  skipping `/api/hosts/address` and `/api/auth/tenant-handoff`; on the same
  origin the proof is dropped and the clean path is loaded. A pick on any other
  path of an organisation's address resolves the team's address, so a cold
  link is resumed. Other callers of `switchUoaTeam` do not ask for a handoff.
  Both picks belong to `TeamOpeningProvider`, above the appearance boundary
  and the shell's content fence: applying the switched session re-resolves the
  appearance and retires the old team's content, which unmounts the picker, so
  a picker-owned attempt would be cancelled before it could leave and the new
  team would render under the old address.
- Every one of these leaves through `useEntryDeparture`
  (`admin/src/providers/EntryStageProvider.tsx`). The waiting card stays up
  until the document goes. Until then the shell does not mount again under the
  session the document leaves with, and `TenantHostGate` starts no team switch,
  so regaining focus on the way out cannot pull the session back onto the
  address being left. A document restored from the page cache carries on as
  it was. One the browser has not left after eight seconds offers Try again,
  which sends it to the same address again, and keeps offering it. The
  document is never handed back on a clock: the session it held has moved on,
  and a sign-in callback's code is spent, so nothing beneath the card could
  carry on.
- A redeemed proof's `tenantTeam` is written into
  `tenantHostKeys.team(hostname, teamPath)` before the session applies, so the
  gate's `useTenantTeam` is already answered. A portal redemption carries none
  and the gate asks as before.
- On `/login?return=…` the form shows at once; validation runs in the background
  and only a signed-in session leaving for the return waits on it.

Sign-in starts at `nessie.works/login`, or on the tenant address a signed-out
person opened (below); a verified tenant return preserves organisation and
team selection. A sign-in that cannot finish on a team's address (below)
completes on the shared entry, and its interactive authorization must finish
before the handoff. Cancellation clears the pending return. Unavailable return
handoffs show retry rather than holding an endless loading screen.

### Sign-in starts on the address a person opened

Somebody signed out on a team's or an organisation's address sees that
tenant's own door (`TeamHostSignIn`, the signed-out `OrgPortal`). Its Sign in
used to send them to `nessie.works/login?return=…`, which showed the product's
own sign-in screen with a second button, Get in, for the decision they had just
made: two near-identical pages before the provider. The door
(`TenantEntrySignIn`) now reads which sign-ins the browser already holds
(`GET /api/auth/accounts`) and is one of two things. Neither is drawn until
that answer is in, so one is never swapped for the other.

**The browser is already signed in to this organisation.** It is not asked to
sign in again. The door lists that sign-in under "Signed in on this device"
(`SignedInAccountsChooser`, the component the shared entry uses) for each
person whose own UOA directory holds a team in the address's organisation
(`signedInAccountsOf`). Continue is the slot refresh every account switch is
([multiple accounts](../deployment-modes-and-auth-spec/multiple-accounts.md)):
the same sign-in, carried to this address by its own cookie. No provider, no
second page, and nothing else that is open with that sign-in is signed out.
`TenantHostGate` then does what it does for any signed-in arrival: it opens
the team the address names, or on an organisation's own address that person's
teams there to choose from. **Add another account** beside the list starts a
new sign-in from this address and asks the provider for its account chooser.

**Otherwise Sign in opens the provider itself**
(`admin/src/lib/tenant-entry-sign-in.ts`):

- It asks for the same registered redirect the shared entry asks for
  (`teamSignIn.redirectUri`), names the organisation the address belongs to
  (`login_flow.organization_id`) and, on a team's path, the team as
  `team_hint`. UOA takes a member of that team into it without showing its
  chooser; a hint that matches none of the person's teams is ignored and the
  chooser shows. The hint grants nothing.
- The pending copy carries the address the person was on, so the code UOA
  delivers to `<team>/login` opens that screen. An address too long for the
  copy opens the team's landing.
- The address that began the sign-in clears its own pending record when the
  code arrives there, and a sign-in abandoned with Back does not keep the
  tenant's own address as a pending return.
- A browser that holds a sign-in for some other organisation is asked which
  account (`prompt=select_account`), since the one it has does not belong here.

The door goes to the shared entry, which can always start a sign-in, only when
it cannot start one itself: the deployment offers several providers (a choice
the shared entry presents) or one with no team arrival; the browser is a native
shell; the session was refused by the API (its sign-in asks the provider for
another account there); the browser's sign-ins could not be read; or the
launch failed.

Signing in from a tenant’s timeout screen uses the shared entry, as do Choose
or create a team and signing in again after a refused switch.

### Sign-in finishes on the team's address

An ordinary browser sign-in used to end in three documents: the code came back
to `nessie.works/login`, the exchange answered a handoff, the team's address
redeemed it, and only then did the app start. Measured on production, the
exchange took about 5.8 s and the redemption about 3.2 s, each behind a full
load of the admin bundle. The code now arrives on the team's own address and
is exchanged there, once.

UOA matches redirect URLs byte-for-byte, and team addresses are made at
runtime from labels UOA owns, so they cannot be registered one by one. The
signed sign-in config instead declares a template
(`login_flow.team_redirect`, `uoaTeamSignIn` in `api/src/services/uoa-auth.ts`):

- `redirect_url`: `https://<base domain>/login?arrive=team`, a registered
  redirect of its own. A browser asks for it only when it can finish on a team
  address, so an older client, a native shell (`nessie://auth/callback`) and
  every flow listed below never receive a code anywhere new.
- `template`: `https://{org}.<base domain>/{team}/login`. UOA fills it with
  the labels of the team the sign-in resolved, delivers the code there and
  binds the code to that address.

It is declared only when teams have addresses and the registered redirect is
`/login` on the team base domain, because UOA accepts a template only for a
direct subdomain of a registered host. A UOA that does not know the claim
ignores it; a sign-in that resolves no team answers on `redirect_url` itself.
Both are the shared entry, which completes them as before, exchanging with
`…/login?arrive=team`.

The browser side:

- `LoginPage` and a tenant's own door pass the provider's offer
  (`AuthProviderDescriptor.teamSignIn` from `GET /api/auth/providers`) to
  `startExternalSignIn`, which takes it only for an ordinary browser sign-in:
  no added account, no team reauthorization, no invitation, no organisation
  sign-in link and no screen of the shared origin to return to
  (`teamArrivalOf`). Those complete where they began.
- The pending record is per-origin `sessionStorage`, so the launch keeps a copy
  in a cookie on the team base domain for the round trip
  (`admin/src/lib/portable-sign-in.ts`): `__Secure-nessie_signin_<state>`, ten
  minutes, `Secure`, `SameSite=Lax`, one per `state`. It holds the PKCE
  verifier, the language staged on the sign-in screen and the validated tenant
  return; the launch hands the last two over rather than leaving them to be
  applied again by a later sign-in. Whichever address the code arrives on
  removes the copy. A launch that cannot keep the copy does not leave for the
  provider. Every origin under the base domain serves this app, which is the
  trust the cookie's reach assumes; the code never travels with it.
- On the team's address, `<team>/login?code=…&state=…` with its copy is an
  incoming entry of kind `sign-in`
  (`readIncomingTenantSession`), handled exactly as a handoff is: the address
  is cleaned before anything is sent, no saved account is woken, the code is
  exchanged through `POST /api/auth/session` into a slot of its own, and the
  wait is the one waiting card. It opens the screen the person asked for when
  that is on this team's address, and the team's landing otherwise; the team
  chosen at the provider is the team entered. A code with no copy (an old
  link, another browser) is dropped from the address and the visit proceeds as
  any other (`discardOrphanTeamArrival`).
- The exchange presents the address the code arrived on as `redirectUri`. The
  API accepts a registered redirect or the exact shape the template produces
  (`ensureExchangeRedirectUrl`); UOA refuses any address other than the one it
  delivered to. For a team address the response carries `tenantTeam` and
  `tenantTeamPath` instead of a handoff (`teamArrival` in
  `api/src/routes/auth-browser-handoff.ts`): UOA fills the address from the
  team the code was issued for, so the session is on the team the address
  names, and the seed answers the gate's team read.
- While the exchange runs the card shows the organisation the address names,
  and the team it signed into as soon as the exchange answers
  (`AppearancePending`; a provisional name on the entry stage gives way to a
  team, once).

A team whose label is one of the static roots above has no path address, and a
code UOA delivers for it reaches the static server rather than the app. UOA
reserves `api` and `assets`; `admin-assets`, `healthz` and `licenses` are not
reserved there.

### Teams without a verified address

The homepage keeps the tile visible with `href: null` and “Address unavailable”.
An active team founded under another product must resolve through UOA's recognized
product namespace; its founding domain alone is not a reason to disable the tile.
An ambiguous organisation slug still has no verified address and must be resolved
through UOA's existing organisation controls, never by choosing an arbitrary row.
It never links that tile to a shared app that might open a different team.
An organisation portal keeps its membership list and shows an address error.
An already-completed in-app switch with no address leaves for the homepage;
it never renders another team beneath the previous team's URL.

### Installed native shells

Installed native shells retain their pinned frontend origin and in-app routes.
On a phone, an unmatched route waits for session restoration. If the person
is signed out, it follows the ordinary Channels entry to sign-in or local
bootstrap. Signed-in people still see the missing-page screen for broken links.
On a hosted app address under `/app`, an installed shell can identify just
its origin. The admin resolves that address before starting the router so a
signed-out launch opens sign-in under the same folder.
Installed Nessie Family opens family teams and installed Nessie opens work
teams. When a restored session selects the other interface, the shell resolves
an eligible team through the existing UOA switch before drawing team content.
The installed team menus offer only teams and invitations for their interface,
including teams reached through another signed-in account.
The legacy host remains served for them and for cached clients. They do not
follow browser team addresses or use browser cookie handoffs. Removing their
origin requires a separate native release and IPC/deep-link verification.
`NESSIE_NATIVE_ADMIN_PUBLIC_URL` keeps recovery onto that pinned origin separate
from browser sign-in; returning from a tenant path strips its team prefix.

## Shared browser entry hosting

The apex web nginx proxies login, authenticated routes and public forms to the
admin container. Marketing stays at the homepage. Admin build assets live under
`/admin-assets/`, separate from the website's `/assets/`; shared public scripts
and icons are proxied too. Admin responses retain their own CSP. Build freshness
checks fetch the current document, so apex login never compares itself to the
marketing HTML.

Hosted Compose sets `NESSIE_ADMIN_PUBLIC_URL=https://nessie.works` and
`UOA_REDIRECT_URL=https://nessie.works/login` for API and worker. UOA's generated
signed configuration uses that exact redirect. The apex joins the credentialed
CORS allowlist because it now hosts sign-in. The legacy native origin remains
allowed. Tenant admission and the single API origin do not change.

## A family has no address of its own

Every family lives at one address, `NESSIE_FAMILY_ORIGIN`
(`https://family.nessie.works`). The family website is that host's root and
the app is its `/app` folder (`INTERFACE_APP_BASE_PATH`, `@nessie/schemas`).
They stay two components, the static site and the admin, and the web server
routes between them (`infrastructure/docker/web-nginx.conf`). Ruling of 17
November 2026: thousands of families would exhaust what on-demand
certificates allow, so no family ever has `<family>.<base>` or a team path.

**What a family is here.** An organisation with exactly one team, because UOA
needs both, whose team's interface is `family`
([team model](team-model/family.md)).
`POST /api/v1/identity/teams/organizations` with `interface: "family"` creates it; the
organisation's label is generated there (`family-` and 20 random base32
characters, `generated-organisation-address.ts`), sent to UOA once and never
chosen, stored, shown or served. A `slug` with a family is refused
(`400 ADDRESS_NOT_CHOSEN`).

**Never a tenant host.** One function pair decides it,
`organisationHasTenantHost` and `teamHasTenantHost`
(`api/src/services/team-app-address.ts`), reading the team interface:

- `/api/hosts/tls-check` answers `404` for a family's organisation or team
  hostname, so no certificate is ever requested for it;
- `/api/hosts/resolve` answers `{ kind: null }`, as for a label nobody holds;
- `/api/hosts/team` answers `team: null` and `/api/hosts/address?orgId=`
  answers `url: null`;
- a handoff naming a family's hostname is an unavailable target.

`family` is a product label (`PRODUCT_RESERVED_LABELS`), so the family address
is never a tenant either. One window is known: the local team, and with it the
interface, is born on the creator's first switch, a moment after UOA creates
the organisation. Until then the generated label would resolve like any
organisation's. It is 100 random bits that only its creator's directory
holds, so nobody can ask for it, and the issuance-rate gap under "Known, and
not closed" is unchanged by it.

**Where a family opens.** `resolveTeamAppUrl` answers `<family origin>/app`
for a family and the path address for every other team. `/api/hosts/address`,
the switch's and the shared entry's handoffs (`issueTeamAddressHandoff`) and
the landing's tiles and entries use it, so switching to a family in the team
menu goes to the family address and switching from a family to a work team
goes to that team's address, both through the existing handoff. Without
`NESSIE_FAMILY_ORIGIN` a family's address is `null`, and the app opens it
where the person already is (a local install).

**The admin under `/app`.** `/api/hosts/resolve` answers the family host with
`interfaceApp: { interface: "family", basePath: "/app" }` and
`signInOrigin: <family origin>`, matched by exact hostname. The bootstrap
takes `basePath` as the router's basename, exactly as it takes a team path, so
`appDocumentPath`, `appRoutePath`, the service worker's scope (`/app/`) and its
notification links follow without code of their own. The document's manifest
is swapped for `/family.webmanifest` (`start_url` and `scope` `/app/`), so an
installed app never claims the website. The family host is not the shared
entry: a sign-in there stays there (no `activeTeamHandoff`), and
`HostedBrowserEntry` keeps a session whose team is a family and sends a work
team's session to that team's address. On `nessie.works` a family session is
sent to the family address the same way.

**Origins, compared exactly.** The family origin joins the CORS allowlist and
the stream CORS headers as a listed origin, and `<family origin>/app/login`
joins the signed config's `redirect_urls`. Neither is a suffix test:
`evil-family.nessie.works` and `family.nessie.works.evil.test` are refused
(`api/test/family-address.test.ts`). Refresh cookies and multiple accounts are
unchanged: the API's cookies are on its own origin, the family origin is one
more admitted origin, and a handoff carries the selected slot across as it
does between tenant addresses.

**Sign-up from the family website.** The website opens
`/app/login?launch=sso&intent=family&family=<name>&adults=<n>&children=<n>&help=<list>`.
The sign-in screen keeps those answers in this origin's `sessionStorage`
(`nessie.admin.family-sign-up`, `admin/src/lib/family-sign-up.ts`), never in a
cookie, which the API on the same site would receive. The launch returns to
`/login?intent=family`, so the code comes back to `<family origin>/app/login`.
Signed in, a person with a family opens it, and anybody else gets a family
named as they told the website, opened on its setup route (`/setup`), where
the answers wait for the setup screen. Only a sign-in this tab launched
creates the family without asking (the kept answers are marked `launched`
when the person presses sign in); somebody already signed in who opens a
sign-up link is shown the name and creates nothing until they press Create
family, so a crafted link cannot found a family by being visited. A person whose exchange created their
account (`firstSignIn` on `POST /api/auth/session`) and who came through no
other doorway is asked "What will you use Nessie for?" on
`/login?intent=choose-use` before they are taken anywhere.

**The edge.** Caddy's `family.nessie.works` block proxies to `nessie-web` and
carries `tls force_automate { key_type p256 }` like every one-label host of
ours ([the runbook](../deployment/team-hosts.md#the-family-address)). nginx
sends `/app` and everything under it, `/admin-assets/`, `/illustrations/`,
`/family/` and the admin's root scripts, manifest and icons to the admin
container, and the rest to the static site; the work site's block stays the
default server.

The sign-in screen on the family address is Nessie Family's own doorway
(`admin/src/lib/sign-in-brand.ts`): the family logo, a welcome line from the
`family-sign-in` catalogue, the two family languages, and no list of work
teams, download link or documentation link. The layout, the button and the
sign-in itself are the same as everywhere else. The tab's icons and the
installed app's manifest are the family's too (`admin/src/lib/interface-app.ts`,
`admin/public/family.webmanifest`).

**The hosted sign-in page.** The page UOA shows after Get in wears the look
the signed config describes (`ui_theme`), and a sign-in that finishes on the
family address or in the Nessie Family app gets the family's: the family mark
(`/brand/family/icon.png`, served by the API from
`admin/public/family/logo/icon-512.png`, because UOA loads a logo only from the
config's own domain), the name Nessie Family, the family's paper, card, ink and
blue (`FAMILY_SIGN_IN_COLORS`, the `--family-*` tokens) and its round buttons.
`signInInterfaceOf` (`api/src/services/uoa-sign-in-theme.ts`) decides it from
the redirect alone: `<family origin>/app/login` or `nessie-family://auth/callback`,
compared exactly, is the family's; every other address, the work address and
each tenant address, is Nessie's and keeps the palette the person chose,
exactly as before. Nothing a visitor types chooses it: the `theme` a sign-in
sends is ignored for a family, and the redirect is a registered one. The
authorize call and the code exchange derive the same config URL from the same
redirect (`themedConfigUrl`, `?interface=family` instead of `?theme=`), the
config route builds the family's `ui_theme` for it, and a stored family config
renews (`ensureStoredConfigUrl` accepts `interface=family` and nothing else
there). Only the look differs: the redirects, login flow and organisation
features are the same config. Not seen: the real UOA page with this config;
the tests prove the config each address asks for (`api/test/uoa-family-sign-in-theme.test.ts`).

## Existing edge compatibility

The following edge rules still admit legacy two-label hostnames for installed
and cached clients. Current browser links use only one organisation label.
Retiring legacy TLS/CORS shapes is a separate rollout; never remove product
certificate policies while changing frontend routes.

## Matching a hostname is a label comparison, never a suffix test

`https://design.acme.evil-nessie.works` ends with `nessie.works`. So does
`https://nessie.works.attacker.test`. Both must be refused, so every check —
CORS admission in `server-origin-policy.ts` and parsing in the resolve route —
splits on dots and requires **one or two** legal DNS labels in front of the
base domain, over https, with no explicit port. One is an organisation portal
and two is a team; anything else is refused. `endsWith` is a bug here, and the
tests in `api/test/cors-origin.test.ts` exist to keep it one.

Admission is a check on the hostname's *shape*, not on whether that tenant
exists: an origin under the base domain is admitted without a UOA round trip on
every preflight. That is safe only because control of any `*.nessie.works`
origin requires control of the zone — and a name with no certificate cannot
complete a TLS handshake, so no browser can ever originate from one.

## The edge: DNS is free, certificates are automatic

Founding an organisation or creating a team makes its address work with no
edge change. Getting there cost an outage, and the configuration that makes it
safe has one stanza that looks removable and is not.

### DNS needs nothing per tenant

RFC 1034 says a wildcard matches exactly one label, and that is what the
per-organisation record in the old version of this rule was written for.
**Cloudflare's authoritative DNS does not behave that way.** A single
`*.nessie.works` A record answers at any depth — verified against the zone's
own nameserver, where `a.b.c.nessie.works` resolves. One record covers every
organisation portal and every team address, for ever.

Confirm before relying on it if the zone ever moves to another provider: this
is provider behaviour, not a standard.

### Both are issued on demand

Two wildcard blocks, and nothing is listed in either:

```
*.nessie.works {                  # organisations
	tls { on_demand }
	...
}

*.*.nessie.works {                # teams
	tls { on_demand }
	...
}
```

**Founding an organisation or creating a team makes its address work.** Nobody
edits the edge. On the first TLS handshake for a name Caddy has not seen, it
asks whether that tenant exists and issues over HTTP-01 if so. Measured on the
live proxy: **2.95 s** for the first visit to a hostname with no certificate,
**0.15 s** for the next one.

A Caddy site-address wildcard matches exactly one label (measured:
`*.nessie.works` matched `acme.nessie.works` and not
`design.acme.nessie.works`; neither matched three labels), which is why there
are two blocks rather than one.

#### The product's own hosts must carry `tls force_automate { key_type p256 }`

`api`, `app`, `www` and every other hostname this product serves itself is one
label, so `*.nessie.works` covers them too. Each of their site blocks carries

```
tls force_automate {
	key_type p256
}
```

**Remove it and those hosts go down.** The handshake fails with `tlsv1 alert
internal error`, even though each has its own site block. That is what **took
the production API down for about two minutes on 2026-09-06**, when the
wildcard was first added without it.

The cause, measured on the edge's Caddy version rather than assumed: since
Caddy 2.10 a hostname that a wildcard site block covers is no longer managed on
its own. It falls to the wildcard's on-demand policy, the gate is asked whether
`api.nessie.works` is a tenant, correctly says no, and no certificate is
served.

**Both halves are load-bearing, and each alone fails**:

| The product's blocks carry | Reload | Cold start | Restart |
|---|---|---|---|
| nothing | fails | fails | fails |
| a policy of their own (`tls { key_type p256 }`) | fails | fails | fails |
| `tls force_automate` | **works** | fails | **fails** |
| both | works | works | works |

- The option (`key_type p256`, which is already the default and changes
  nothing else) gives those hosts an automation policy of their own, listed
  ahead of the wildcard's. Without one they are matched by the on-demand
  policy.
- `force_automate` makes Caddy manage them at all, now that a wildcard covers
  them.

**The third row is the trap.** With `force_automate` alone the hosts are
managed under the on-demand policy. A reload keeps serving the certificate
already in memory, so everything looks fine — until Caddy next restarts, and
`api`, `app` and `www` all fail together. A check that only reloads cannot see
it. The first attempts at this, recorded here before as proof that it "cannot
be automated", each tried one half.

Two rules follow:

- **A new one-label hostname of ours** — a status page, a docs host — gets the
  stanza in its site block **and** its label in `PRODUCT_RESERVED_LABELS`
  (below), before it is used.
- **Run `infrastructure/edge/tenant-hosts-probe.sh` before the edge's Caddy
  moves.** The edge floats on `caddy:2-alpine`, and all of this is adapter
  behaviour, not documented contract. The probe runs these blocks in a
  throwaway Caddy through a cold start and a restart and fails if any of the
  product's hosts is refused or is ever put to the gate;
  `--without-own-policy` shows the outage on demand.

#### The gate is `GET /api/hosts/tls-check`, and it is stricter than resolution

Wiring the edge to `/api/hosts/resolve` would be the obvious shortcut and a
serious bug. Two reasons, either one sufficient:

- It answers **200 with `kind: null`** for a hostname it does not recognise.
  Caddy reads any 2xx as yes, so every name anyone ever tried would get a
  certificate.
- For a team hostname it verifies only the **organisation** label, because a
  branded page for `<anything>.acme.nessie.works` is harmless — it shows Acme's
  mark and a sign-in button. A certificate is not harmless. Let's Encrypt
  allows roughly 50 per registered domain per week, counted across the whole of
  `nessie.works`, so a made-up team label that earned one would let anybody
  exhaust issuance **for every tenant at once**.

So the gate verifies the tenant the hostname names — the organisation for one
label, the **team** for two — answers `204` or a bare `404` and nothing else,
and treats UOA being unreachable as no. Confirmed against production, asked
through the edge's own dispatcher: real organisations `204`; `api`, `app`,
`www` and a made-up organisation `404`.

#### The product's own hostnames are never tenants

`app`, `api`, `www` and this deployment's other labels are refused by
`parseTenantHost` before UOA is asked. UOA reserves them as organisation slugs
too, and that is the primary defence — but the hostnames being protected are
**ours**, and a security property of this product should not depend on a list in
another repository.

What it prevents: if such a label ever resolved to an organisation, the host
gate would render that tenant's portal **in place of the product on its own
canonical origin**, and this gate would tell the edge the name deserved a
certificate. A label added to the deployment later — a status page, a docs host
— belongs in that set, and in the edge config, before it is used.

#### And it is authenticated, by `NESSIE_TLS_CHECK_KEY`

The question it answers is *does this team exist* — which this product
deliberately keeps behind authentication. `/api/hosts/team` is authenticated
and the branded team page never names its team, precisely so a guessable
address cannot be confirmed. An open gate would hand that back through the side
door, so the edge presents a shared secret.

**In a header, `X-Nessie-TLS-Check-Key`, never in the query string.** It rode in
the URL when this shipped, and request logging records URLs: the secret was
written in clear text into this API's logs on every ask. Found by a security
review, confirmed on the running system, and the reason the rule is absolute — a
secret in a URL is a secret in a log.

Every failure refuses, not only the one error class the handler used to name. An
unhandled throw becomes a 500, and a 500 is a refusal a caller can tell apart
from the others, which defeats the point of making them identical.

**Unset means the gate refuses everything.** An install that has not configured
it cannot be turned into an existence oracle, and on-demand issuance simply
does not happen there — the right default for every deployment that does not
route tenants by hostname.

#### One `ask` endpoint, two products

`on_demand_tls.ask` is a **single global setting** on a proxy fronting around
forty products, and another product already owned it. It now points at a
dispatcher — a loopback-only site block in the same Caddy — which routes by the
`domain` being asked about and forwards anything that is not ours to the
endpoint that had it before. Nessie must never take that setting for itself.

The dispatcher lives inside Caddy rather than in a container of its own on
purpose: if Caddy is down nothing is being served anyway, so it adds no failure
mode. A separate container would add one, and it would fall on the *other*
product. It was checked against the previous owner's endpoint domain by domain
before the switch, and answered identically every time.

The key is forwarded on the Nessie branch only; the other product neither needs
nor should see it.

Two things the dispatcher must keep doing, both found by review after the first
version shipped without them:

- **Match case-insensitively and tolerate a trailing dot.** SNI is not
  guaranteed lowercase and an FQDN may carry the root dot. The first regex
  (`~\.nessie\.works$`) missed both, which sent a *nessie.works* name to the
  other product's gate to be decided — an availability bug in that direction,
  and not a trade to leave to luck. The apex is now classified explicitly and
  refused here rather than falling through.
- **Bound the upstream.** `dial_timeout` and `response_header_timeout` on the
  Nessie branch: without them a slow-but-up API holds the TLS handshake open
  inside the single Caddy process that fronts every other product here. A
  timeout is a refusal, which is the safe direction. Measured, the gate answers
  in 40–70 ms, so the limits sit nowhere near the healthy path.

#### Known, and not closed: issuance rate

`tls-check` stops *fake* names, but nothing bounds issuance for **real** ones.
Someone able to create teams cheaply — or found organisations, which any member
may do — could mint enough certificates to exhaust Let's Encrypt's weekly
allowance for the whole of `nessie.works`: a denial of service against every
tenant, not only their own.

A true wildcard certificate for `*.nessie.works` would take organisations out
of that budget altogether, but it can only be issued over DNS-01, which stock
`caddy:2-alpine` cannot do. That means a custom Caddy build on a proxy that
fronts every other product on the host; it is the step to take when volume
forces it, not before.

It is unpatched because neither obvious fix is right alone: Caddy's
`on_demand_tls` limiter is global and would throttle the other product sharing
this proxy, and a per-organisation budget needs issuance state this product does
not keep. Design it before building it.


## The tenant's address is the tenant's brand

Organisation portals, signed-out team entry and unavailable states use the
organisation's name and logo on the shared slogan-style `SignInSurface`.
A missing or broken organisation logo uses Nessie's Loch Ness mark; team choices
use their own team images. Waiting and refusal states retain `EntryCard`. Public resolution does not
disclose team names or IDs. Shared login remains neutral; a tenant's theme
never changes it. An explicit user theme choice continues to take precedence.

Portal switch failures remain above appearance remounts, scoped to the initiating
account and organisation, so address-lookup failures retain their retry controls.

## One waiting surface

Every wait on the way into a team is one card, drawn by one owner: the entry
stage (`admin/src/providers/EntryStageProvider.tsx`, drawn by
`admin/src/components/overlays/EntryStageSurface.tsx`), mounted above the host
lookup, the appearance boundary, the tenant gate and the shell. A gate that is
not ready renders `EntryHold` in place of what it guards and draws nothing
itself. The stage is up while any hold remains and fades off the app when the
last one lets go, after a short grace so that one gate handing over to the
next never lowers it. `admin/test/entry-stage-ownership.test.ts` fails a
screen that draws its own waiting card and a gate that leaves for a team's
address without the stage. [Overlays](../navigation/overlays.md#the-entry-stage)
records where it sits on the layer scale.

- **One shape.** The card always has a place for the team's picture, its name
  and one line of status. A place is unfilled while it is not known, so
  learning it moves nothing. `index.html` paints the same markup before the
  bundle runs.
- **One palette.** The stage wears the neutral startup palette on every origin
  and in every phase: before the account's appearance resolves
  ([startup appearance](../testing/startup-appearance.md)), after it, and across
  a document load. Its background stays white like `SignInSurface`, including the skeleton.
  The app's resolved theme begins when entry finishes.
- **The team, or nothing.** The card names the team being opened when a wait
  knows it from the person's own directory — the row that was picked, the
  target of a reauthorisation or an invitation, the team this address opens —
  and never the organisation as a stand-in. The first name stays until the
  stage starts to come down: a later wait cannot replace the team somebody
  picked with the address they are leaving, and a wait that begins while the
  card is still fading is a new one. Nothing is remembered between documents or
  between people, so a signed-out visitor is never told which team an address
  opens, and a team's own address shows its name only once the session that
  proves it has been restored.
- **Words when there is someone to tell.** “Opening your team…” appears once a
  wait below the appearance boundary holds the stage: the sign-in callback, a
  picked team, the tenant gate, the shell. The host lookup and the appearance
  boundary hold it without words, because the visitor may be signed out and
  their language is still being resolved. Words that were shown stay until
  the stage starts to come down. A screen reader hears them from the stage's
  own live region.
- **Out of reach beneath.** What the stage covers is inert, from the moment a
  wait holds it to the moment the last one lets go. A picked team also opens
  the blocking overlay that owns focus over the screen it was picked on and
  returns focus there if the switch is refused
  (`admin/src/layouts/admin-shell/TeamOpeningOverlay.tsx`). That overlay
  closes once the card offers a way out, so the keyboard can reach it. The
  undecorated
  desktop window's frame wraps the stage, so its drag area, controls and
  resize edges keep working.
- **Waiting and recovery.** Appearance and tenant checks keep the progress
  bar until they resolve or reach their 12-second deadline (host resolution keeps
  its 30-second bound). A confirmed sign-out
  opens the sign-in screen immediately. A timeout opens recovery, where a known
  tenant can offer Sign in. Other waits and pending handoffs offer their retry
  after eight seconds. If the browser backgrounds while leaving for a team's
  address (for example, iOS Universal Links or Android App Links handed the
  navigation to the native app), the card switches immediately to “You’ve been
  redirected to the app.” with **Open in app** and an **Open in browser** link
  underneath that renews the handoff onto a browser-only entry path
  (`/open-in-browser` / `/<team>/open-in-browser`) outside Universal Links and
  App Links, then restores the original route on arrival. Recovery shows actions
  without the progress bar or “Opening your team…” announcement. On the ordinary
  browser origin and in native shells, Sign in can retire an
  unanswered ambient startup: fence renewal, invalidate the old coordinator, clear
  its local bearer and queries, then expose login with a fresh coordinator. Remote
  accounts remain intact; explicit login creates its own slot and reopens renewal.
  Incoming handoffs cannot take this escape, and late reads cannot restore the old
  session. A sign-in callback offers Try again, which is the
  sign-in address without its spent code. A departure the browser has not
  made offers Try again in their place. Handoff departures mint a fresh proof for
  the exact destination on retry; the live user, session, team and account slot
  must still match before and after renewal. Account retirement, Back and a newer
  departure also fence delayed renewal results.
  Incoming-entry retry stays in the same document: cancel its pending transport,
  drain that operation, and retry the exact retained proof or landing selector.
  It honors Retry-After, keeps ambient accounts fenced and rejects late responses.
  Cancellation also covers canonical renewal lookup and body reads; a retired
  lookup cannot redirect, and repeated retries can replace a stalled lookup.
  Explicit retry takes ownership before cancelling the automatic attempt. Its
  retired timers and online events cannot restart canonical navigation; an early
  click during Retry-After keeps the scheduled attempt. Once navigation starts,
  further renewal requires another explicit retry, which remains available.
  Invalid or expired proofs fail closed and expose ordinary sign-in at the same
  destination; throttled handoffs use the existing canonical proof-renewal path.
  Other waits reload. The gates' 30-second refusal keeps the same incoming-entry
  recovery owner instead of discarding its cleaned fragment.
- **Account-owned identity.** Changing the user or account slot retires the old
  stage, team name, image and departure. Team switches within the same account
  retain continuity. Only an explicitly selected saved-account row can carry its
  selected team opening into that exact account; an unrelated replacement cannot.

Doors and team selection use the shared sign-in template with the organisation's
identity. Refusals remain actionable entry cards. No team is disclosed before
membership has been verified.

## The landing lists the teams you are signed into

`GET /api/auth/landing-teams` admits only configured `NESSIE_LANDING_ORIGIN`
origins and echoes that exact origin with credentials and `Vary: Origin, Cookie`.
It reads every presented live refresh session without rotating it. Expired,
revoked and unbindable sessions contribute nothing. Accounts sharing a team
produce one tile; active teams appear first.

The response contains label, organisation name, avatar, active flag, the nullable
verified destination and a nullable `entryHref`. UOA membership reads use the
existing bounded directory cache. Verified destinations include the team path
and `/channels`. Local installs retain their configured app destination.

The homepage follows `entryHref`, never a bare tenant destination. The canonical
entry binds the exact cookie slot, refresh family, session, person, credential
epoch, destination and stable target team in a purpose-signed fragment selector.
The selector is not a credential: redemption requires that family's current
HttpOnly cookie, live original UOA proof, and current membership and address.
Its deadline cannot exceed the local family, upstream refresh or original-proof
deadline. It remains usable after ordinary cookie rotation, but never selects a
replacement family or a different account. Deduplication retains the source
account of the winning active team entry.

The canonical entry withholds any account saved on that origin until this exact
selection is admitted. It cleans the fragment before redemption and owns the
loading view through target authorization. The ordinary login and active-team
redirects cannot race it. Only then is the short-lived tenant handoff minted.
A refused selector never restores an unrelated account; a target requiring
reauthorization uses UOA's normal exact-target flow. No access token, refresh
token or UOA assurance reference appears in either address.

The sign-in page lists the same teams, to the right of its button. Production
serves that page on the landing's own origin (`nessie.works/login`), so it makes
the same read with the same reader (`fetchLandingTeams` in
`packages/sign-in-surface`) and draws the same rows (`SignedInTeamsList`); the
route admits no new origin for it. The page asks only when it is on that origin
(`canReadLandingTeams`, `admin/src/facades/auth/landing-teams.ts`): a native
shell, a local install and an enterprise host would only be refused, so they
keep the accounts signed in on this device instead. So does a device that
remembers a sign-out (the ambient-refresh fence, or a signed-out slot): the
read names no slot, so it cannot leave out a family whose revocation was lost,
and that family must not come back as a team one press away. The page does not
ask for an organisation's sign-in link, an invitation, a team choice or a
sign-in the API just refused, each of which names its own destination. A signed-in session that
opens `/login` is still sent straight into its team, so the list is what a
person sees while adding an account, or when this browser's current sign-in has
ended and others have not.

## Local development and verification

Use the worktree's fixed API/admin port pair (defaults 5454/5455).
`http://acme.localhost:<admin port>/design/channels` exercises path routing;
Chromium resolves .localhost names to loopback. Ordinary local mode leaves
`NESSIE_TEAM_HOST_BASE_DOMAIN` unset.

Run [the tenant-path checks](../testing/tenant-paths.md) and the handoff journey
locally and headless. Browser UI suites stay outside CI.

## Organisation continuity through hosted sign-in

Email invitation acceptance uses UOA's opt-in `login_flow.invitation_return_target`
contract. Its allowlisted browser continuation carries `uoa_invite_org` and
`uoa_invite_team`, public stable references rather than authentication proof.
`LoginRoute` holds that entry through live session restoration and the existing
UOA team switch or exact-target reauthorization. An old tenant return cannot
override it. Signed-out entry preserves the invitation in PKCE return state and
scopes the chooser to its organisation and team hint. Cancellation or browser
Back retains the destination for deliberate retry; malformed or refused targets
never open the previous team. The switch remains one operation while the selected
team's appearance remounts the entry view. A completed callback retains its
navigation until the router is available after appearance resolution; it cannot
consume the callback and lose its destination while that bridge is unmounted.

The UOA provider change and this relying-party change must both be deployed.
An older provider still emits a plain login URL with no recoverable destination.

A tenant return is resolved anonymously at SSO launch, including a click before
`TenantReturnHandoff` finishes validating it. The resolved stable UOA organisation
ID travels with the pending PKCE exchange. The authorize and code-exchange calls
use the same signed config URL, whose `login_flow.organization_id` asks UOA to
limit interactive choices to that organisation. This covers an organisation's
address with several teams as well as a team address. Failed resolution retains
the sign-in screen for retry; an unrecognized host establishes no scope.

UOA filters teams, invitations and creation destinations before automatic team
selection and checks the organisation again on completion. Nessie also refuses a
code result selecting a different organisation before creating its session.
Ordinary canonical login without a tenant return stays unscoped. The saved config
URL remains valid for renewal; a later deliberate team switch remains available.
Enterprise intents keep their exact registered configuration and owning UOA scope.

An empty authenticated portal offers Choose or create a team. Its
`/login?intent=choose-team&return=…` entry keeps the verified tenant organisation
but suppresses automatic restoration of the old team until normal UOA sign-in
completes. UOA alone supplies available teams and creation permission; the link
grants neither. It does not invent membership, target a deleted team, or widen
Me or content admission. The same entry remains usable by a member who must
choose an admitted destination rather than create one.

The authenticated `GET /api/hosts/team` and `GET /api/hosts/address` routes use
the existing identity-bound HTTP request read scope. Admission still validates
original assurance and current selected-team authority; profile hydration and
the handler's directory read reuse that request's exact UOA `/org/me` answer.
The scope retires when the response ends. A later request checks UOA again,
including after revocation; POST requests and handoff issuance gain no reuse.
Public address resolution remains separate from membership admission.

Targeted reauthorization pins the existing source account's stable user reference
beside the target in pending PKCE state. The reference is local attempt state,
never an authorize parameter, credential, profile copy or replacement for API
identity checks. The browser requires it before launch; a callback missing it
fails closed. Recovery compares it to the live account inside the session
mutation queue before exchanging the code. Selecting another account during the
provider round trip or while recovery waits cannot turn that callback into a
switch for the new account. A renewed bearer for the same account remains valid.
Unclaimed callbacks leave newer PKCE state, tenant return, notices and navigation
untouched; only the matching attempt owns terminal cleanup. An orphan callback
with neither pending state nor a saved return shows the expired sign-in notice
and returns to ordinary login instead of waiting indefinitely.

Address lookup outages return `503 UOA_AUTHORIZATION_UNAVAILABLE` from
`GET /api/hosts/address` for team hosts, team paths and organisations. A missing
address still returns `200` with `url: null`. Existing GET clients apply their
bounded 503 retries; healthy lookups make no extra calls. The existing API HTTP
error reporter records the route template and status without query values or
upstream bodies. Membership and address disclosure rules are unchanged.
