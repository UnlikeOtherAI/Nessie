# Team hostnames

Authoritative standard for serving a team at its own subdomain. `AGENTS.md`
carries the one-line invariant and points here; **this file is the rule**.

## The shape

```text
https://<organisation.slug>.<base domain>              the organisation
                     e.g.  https://acme.nessie.works

https://<team.slug>.<organisation.slug>.<base domain>  a team
              e.g.  https://design.acme.nessie.works
```

**One label under the base domain is an organisation, two is a team.** Both are
served by the same host-agnostic admin bundle, which resolves its own hostname
and switches into that tenant; there is no per-tenant build and no per-tenant
container. **Every API call from every one of them goes to the one API origin**
(`https://api.nessie.works`): a tenant hostname serves the bundle and nothing
else, so no tenant address ever carries an `/api`.

The initial public `/api/hosts/resolve` read uses an anonymous client. A stale
bearer or rate-limited refresh must not hide the organisation's sign-in page;
session renewal and authenticated `/api/hosts/team` admission remain separate. A delivered
`403 UOA_SESSION_REQUIRED` or `SSO_TEAM_REAUTH_REQUIRED` during session
restoration requires interactive sign-in. The client settles as signed out
instead of retrying that cookie as an outage. The tenant Sign in doorway keeps
the complete original URL through canonical-origin sign-in and handoff.
Unknown refusals, network failures, `429` and `5xx` remain retryable; a failed
explicit team switch continues to retain its source session.

A known tenant keeps Sign in available while “Opening your team…” is waiting
for session restoration or admission. After 30 seconds, the branded timeout
retains that action alongside Try again. Automatic restoration continues,
including `Retry-After`; displaying the action does not clear a session or
start authorization. Choosing it uses the same canonical-origin sign-in and
original-URL return as a signed-out visit. No previous team content mounts
while admission is pending.

Two labels, in that order, and the order is not cosmetic. **The organisation
label is the tenant key; the team label is only meaningful relative to it.**
UOA's Tenant Subdomain Contract (`Docs/brief.md`) states it directly: the
organisation slug is unique per client domain and is the canonical tenant DNS
label, while a team slug is unique only within its organisation and "must never
be used as a DNS tenant key".

So a flat `design.nessie.works` is **forbidden**, and not as a matter of taste:
team slugs are not unique across organisations, so the hostname would not
identify a team. Making them unique would mean machine-renaming every
organisation's default team but one — the opposite of an address somebody chose.

Two organisations may both own a `design` team. Neither can reach the other.

## An organisation's address

**An organisation with a single team is entered by its own name.** What
`https://acme.nessie.works` shows depends on who opened it:

| Who | What they get |
|---|---|
| Nobody signed in | Acme's mark and name, and a way in |
| Somebody with **one** team in Acme | That team. The app opens right there, under Acme's address |
| Somebody with **several** teams in Acme | The directory: Acme's mark and those teams, each entered at its own `<team>.acme.nessie.works` |
| Somebody with no team in Acme | The portal, saying so |

**"One team" is counted from the person's own directory, never from the
organisation.** UOA does not say how many teams an organisation has, and must
not: the label is guessable, and a tenant's internal structure is not public
(`resolveUoaOrgHost` answers the organisation only, for that reason). For an
organisation that really has one team the two counts are the same number, which
is the case the rule exists for. In a larger organisation somebody who is in
just one of its teams also gets that team at the organisation's address — there
is nothing for them to choose between — while a colleague in two gets the
directory.

So a link on an organisation's address opens, for each reader, their own way
into that organisation. **`<team>.<org>.<base>` is the address that names one
team for everybody**, and it works for every team whatever its organisation's
size; nothing redirects it.

**The server decides, in one place** (`api/src/services/tenant-host-address.ts`),
and three reads go through it so they cannot disagree:

- `GET /api/hosts/team` answers an organisation's address with the caller's only
  team there, or `{ team: null }` for none or several. That is membership by
  construction — it can name nothing the caller is not already in — and
  somebody outside the organisation gets, byte for byte, the answer a made-up
  organisation gets.
- `GET /api/hosts/address` gives a team that is the caller's only one in its
  organisation the organisation's address. **The address a switch lands on is
  therefore always one that opens the team it switched to**; build one from
  labels anywhere else and that stops being true.
- The landing's team links follow the same rule, counted across every sign-in
  the browser holds: with two accounts in one organisation, its address would
  open whichever account is current, not necessarily the one whose team was
  clicked.

On the client the organisation's address is then **a team address in every
respect**. `TenantHostGate` asks `/api/hosts/team` for both kinds of hostname
and runs the same switch; `tenant-host-render.ts` holds the app until the
session is on that team and refuses a failed switch exactly as below. The one
difference is deliberate: where a team address refuses, an organisation's has
somewhere else to go. "No team named" and a failed lookup both render the
portal, which lists only what the session already holds.

**The answer holds for the life of the page.** Being added to a second team
does not swap the app for the directory under somebody mid-task; the next load
of the address shows the directory. That is also the one thing that changes an
address somebody already has: once a person has two teams in an organisation,
its address is their directory, and an older link to a channel on it shows the
directory instead of the channel. Accepted — the alternative is guessing which
of the two teams the link meant.

## UOA owns the labels; the product owns the domain

Nessie **stores no slug**. `Team` has no slug column and must not gain one.
Both labels belong to UOA, and Nessie reads them from the directory and resolves
them through UOA on demand. This is the same rule as every other piece of
identity: a local copy would become a second authority the moment UOA's value
changed.

What Nessie owns is the base domain, declared in one place:

```
NESSIE_TEAM_HOST_BASE_DOMAIN=nessie.works
```

Unset means this deployment does not route teams by hostname at all. Every
existing install is in that state until it opts in, and nothing below applies.

## Resolution is a lookup, never an authorization

`GET /api/hosts/resolve?host=` answers *which tenant a hostname means* and
nothing else. It grants no access. The client then runs the ordinary silent
team-switch with the ids it got back, and **that** is where membership is
checked — it fails closed for a team the person is not in.

Consequently:

- **A hostname is a request to look at a team, never a claim to be in one.**
  Someone typing another tenant's address gets their own session and a refused
  switch, not that tenant's data.
- **The `Host` header is not identity.** The API's lint rule against deriving
  identity from `x-forwarded-host` still stands; the hostname arrives as an
  explicit query parameter from the client asking about itself.

## The address bar follows the switch — in a browser only

Every place that moves the page between tenants decides where to go through
one module, `admin/src/lib/tenant-navigation.ts`, and must keep doing so —
`admin/test/tenant-navigation.test.ts` pins each entry point to it:

| Entry point | Browser | Native shell |
|---|---|---|
| `TeamSwitcher`, `useAcceptTeamInvitation`, `useProvisionAndSwitch` — every in-app switch, through `facades/team/navigation.ts` | team's address from `GET /api/hosts/address?teamId=` when it is a different host; on the canonical origin with no address, in-app `/channels`; on a tenant host with no address, the canonical origin | in-app `/channels` on the canonical origin; the address is not even looked up |
| `OrgPortal` (team picked on `<org>.<base>`) | team's address; if there is none, the canonical origin; if neither is known, stays on the portal | the canonical origin |
| `TenantReturnHandoff` (stored `?return=` after sign-in) | the stored tenant address | dropped: forgotten and not followed, so the person stays on the canonical origin |

**Every entry point asks for the team's address as the session the switch
just produced.** The admin's API client is bound to the team the session was on
when it was made, and refuses to run once that has changed — which is what
stops one team's reads landing in another's screen. An address lookup made
after the switch with the client from before it is therefore never sent, and
its caller reads that as "this team has no address". `OrgPortal` did exactly
that: seen on production on 2026-10-06, every team picked from an
organisation's portal opened on `app.nessie.works` instead of its own address,
with a successful switch and no `/api/hosts/address` request in the API's log.
Make the client after the switch (`createApiClient(readCurrentToken())`), as
`useTeamSwitchNavigation` does.

### The selected sign-in follows a browser across origins

Browser storage belongs to an origin. Modern sign-ins select a named API
refresh cookie through a bearer-bound account-slot value in `localStorage`;
a fresh tenant origin has neither value. Navigating there with only a URL
therefore tries the legacy cookie and can return to Sign in even after a
successful team switch. Signing in on the canonical origin and returning
without a handoff repeats that loop.

Before a browser changes documents, `prepareTenantDocumentNavigation` requests
`POST /api/auth/tenant-handoff` with the current bearer and selected slot.
The route requires a human, a matching live cookie session/provider, and a
permitted origin. Tenant targets use the existing UOA host resolver and bounded
membership directory gate from `/api/hosts/team`; no hierarchy or identity is
copied. It returns a purpose-separated signed proof lasting 60 seconds, bound
to the exact origin, account slot, user, session, refresh family and revocation
generation. The proof contains no access or refresh token.

The shared document-navigation helper places the proof in a fragment,
preserving the original path, query and anchor. Fragments are absent from
server request URLs and referrers. Startup removes it through the existing
router, then redeems it through the session coordinator as explicit sign-in.
`POST /api/auth/refresh` verifies the exact request Origin and current family,
cookie possession, user generation and session revocation before using its
ordinary UOA renewal and completion path. Only the signed slot is read or
written. A refused proof fences ambient restoration rather than trying another
saved account; transport failures, 429s and server outages retry the same
attempt. No account is guessed from the cookie directory.

`TenantHostGate` still owns live UOA team admission and holds all tenant
content until the session and address agree. The handoff changes no access
grant. Native shells retain their existing canonical-origin navigation and
account persistence; they do not mint this browser cookie handoff. The
[focused verification guide](../testing/tenant-session-handoff.md) covers the
fresh-origin boundary and rejected-account isolation.

**No tenant host keeps a team that is not its own.** A team address serves the
app, so staying there once looked like the cheap answer, and it was the defect:
switching teams on `general.kilomayo.nessie.works` left that URL over another
organisation's channels, a copied link sent a colleague to the wrong place, and
the next load of the address switched the session back. The canonical origin is
different — it serves every team — so there it stays and routes.

**Not every team has an address to go to instead**, which is why the rule is
"never keep another team" rather than simply "follow the address" — the section
below is about the teams that have no address at all.

### A team with no address leaves for the canonical origin

Every lookup behind a tenant hostname — `/api/hosts/resolve`, the
`tls-check` gate, `/api/hosts/address` — is a UOA `/domain/*` read, and those
are scoped to this deployment's own UOA client domain (`UOA_DOMAIN`, in
production `api.nessie.works`). A person's teams are not: `/org/me` lists every
organisation they belong to, including ones founded on **another product's**
client domain.

So a team can be in the picker and have no address here at all. Measured
against production, an organisation on another domain resolves `kind: null`,
and `<team>.<that org>.nessie.works` does not complete a TLS handshake —
`tls-check` refuses, so no certificate is ever issued for it. **A hostname
built from UOA's labels alone is a dead link, not a shortcut**, which is why
`api/src/services/landing-teams.ts` treats *the address lookup answering* as
the test of whether an address exists, rather than the labels in the directory.
That file has now been written both ways; the labels-only version shipped
briefly and produced links to hostnames that cannot be reached, and this note
exists so the third attempt does not repeat the second.

Those switches go to the canonical origin, which serves every team. **Nothing
is carried in the URL, deliberately.** Every caller awaits the switch before
the document moves, so the session is already on the target when the canonical
origin loads and simply opens on it. A team id in a URL that triggers a session
change would be a forced-switch primitive — membership-checked, so it could
never place anybody in a team they are not in, but enough to move somebody
between their own teams from a third-party link, churn the refresh family and
leave another tab rendering a team the session has left.

**A team an in-app switch cannot address is still opened correctly; a team a
*link* names is not.** That is the remaining gap, and it is the landing's
(below).

**A native shell never loads a tenant hostname as its top-level document.**
`isNativeShell()` is `isDesktopApp()` or `isReactNativeWebView()`. The desktop
shell grants IPC only to `https://app.nessie.works/**`
(`desktop/src-tauri/capabilities/default.json`), so a tenant hostname as its
top-level document loses the deep-link bridge: `ExternalAuthProvider` then
toasts "The external sign-in could not be completed." while the UI stays on the
old team. Tenant hostnames remain unsupported as a desktop top-level document;
widening that allowlist is a separate security decision, not a fix for this.
**A native shell that is already on a tenant hostname leaves it.** The entry
points above are not the only way a document gets there — a link opened in the
window or an older bundle can still land one — and on that host every IPC call
is refused: on macOS the overlay title bar stops dragging the window, because
`data-tauri-drag-region` works by invoking `start_dragging`. `TenantHostGate`
therefore asks `nativeShellRecoveryHref` once the hostname resolves and
`location.replace`s to the canonical origin: the same path from a team host or
from a route on an organisation's address, `/channels` from the portal's root. It renders nothing and runs no team
switch meanwhile; the canonical origin opens on the session's current team.
A stored tenant return is dropped rather than converted into an in-app switch:
the ids behind a return address are not known without another lookup, and the
signed-in canonical origin is already a complete place to land.

**An organisation portal never navigates in-app.** While `TenantHostGate` is
rendering `OrgPortal` it does so whatever the path, so `/channels` on that host
reloads the portal instead of opening the team. (For somebody with one team
there the gate never renders the portal — see "An organisation's address" — and
that hostname serves the app like any team address.)

**Known gap, browsers only:** accepting an invitation
(`admin/src/facades/team/invitations.ts`) and creating a team
(`admin/src/facades/team/provisioning.ts`) still navigate in-app and do not
follow the new team's address. Native shells are unaffected.

**A team host does not draw the app until the address and the session agree.**
Firing the switch and rendering the app underneath it was the second half of
the same defect: the routes below began fetching in the previous team's scope,
and a switch that then failed — silently, because the rejection was swallowed —
left the previous team's channels, projects and search on screen under a URL
naming a different team.

The states that may draw the app are now enumerated in
`admin/src/layouts/tenant/tenant-host-render.ts` rather than implied by a chain
of early returns, because **the bug was a missing branch**, and a missing
branch is invisible in a chain and obvious in an enumeration. A team address
draws the app only when the ids have answered, the session has answered, and
the session is on the team the address names. Everything else waits or refuses
— including `/api/hosts/team` failing or answering `{team: null}`, which on a
hostname that already resolved as a team means UOA is unreachable or the team
is no longer federated. **An address that cannot be verified is not served**,
and the refusal is branded, names no team, and always offers a way out.

**Waiting is a `switchNeeded` fact, not just an in-flight request.** The switch
is fired from an effect, which runs *after* the render that decides — so a gate
that waited only on "a request is in flight" draws one frame of the team the
session arrived on. `tenantTeamSwitchNeeded` is therefore an input to the
enumeration as well as the guard on the request. A refusal outranks it: a
switch that failed leaves the session on its old team, so "needed" stays true
forever, and waiting on it would be a curtain that never lifts.

**What the wait looks like is the tenant's, not the product's.**
`TeamSwitchCurtain` covers the gap in the organisation's own colours and fades
off the app once it mounts, so no part of the wrong organisation is ever
visible and the arrival is not a blank frame. The fade is released by a timer
rather than `transitionend`: a browser that never fires the event — a
background tab, reduced motion, a transition the stylesheet dropped — would
otherwise leave the curtain up over a working app.

**A team host does not re-switch onto the team the session is already on.**
`TenantHostGate` compares the host's `externalOrgId`/`externalTeamId` with the
active `me.uoaTeams` entry (`tenantTeamSwitchNeeded`) and switches only when
they differ. A redundant `POST /api/auth/uoa/team` races the page-load refresh,
which rotates the same refresh-cookie family, and loses with
`TEAM_SWITCH_CONFLICT`.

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

On a tenant hostname the product is not the brand — the tenant is. Three rules
follow, and they are the reason the hostname is resolved server-side before the
page renders at all.

**An organisation portal shows the organisation; a team address shows a way
in.** Signed out, both render the organisation's mark, its name, and the
address, with a single sign-in action. Signed in, the portal lists **the teams
that person belongs to, read from their own session** — never derived from the
hostname, so a guessable address can never become a directory of a customer's
internal structure. (With exactly one, there is no list to show and the address
opens that team: "An organisation's address", above.) A team address never names its team to an anonymous
visitor, which is why `/api/hosts/team` is authenticated while
`/api/hosts/resolve` is public.

**Authenticated is not the check — membership is.** Being signed in was
standing in for having been let in, and those are not the same thing: with a
signed-in caller alone as the gate, any account on the instance could walk
`<guess>.<org>.<base>` and be told, per guess, whether that team exists and what
its UOA ids are. That is the enumeration this route is authenticated to
prevent, handed back through the side door. So `/api/hosts/team` checks the
caller's membership in the team it resolved
(`api/src/services/tenant-host-team-access.ts`) and a non-member gets
`{ team: null }` — **the same answer, byte for byte, that a made-up hostname
gets**, because a refusal a caller can tell apart from nonexistence is still an
oracle. On the client that answer renders the branded "could not be opened"
card, which names no team either.

That check is a **disclosure** gate, not an authorization one, and the
distinction decides what it may read. The ids it guards grant nothing — the
switch behind them re-resolves membership live with UOA and fails closed — so
it reads the same bounded session directory `/api/auth/me` does, rather than
paying a live roster call on every cold load of a tenant host. The worst a
minute-stale entry does is let somebody removed a minute ago confirm a team
they were in; their switch is still refused. A *grant* may never be decided
that way.

It fails closed wherever it cannot answer: no UOA identity, no directory, an
empty one. A cold cache falls back to the caller's own `TeamMember` rows, which
is membership by construction.

The route also carries its own rate-limit family, `hostsTeamIp`
(docs/rate-limiting.md). The check refuses each guess; the limit bounds how
many guesses an account gets to make, which the check alone does not — timing
and upstream load are readable even from refusals.

**The organisation's palette follows the address.** This is the deliberate
exception to "the sign-in screen is instance state, not tenant state"
(`docs/done/2026-09-05-organisation-custom-theme.md` §4.3). That rule holds
because the shared login cannot know whose visitor it has, and one tenant must
not choose it for the rest — neither is true of a hostname that names the
organisation and reaches only its own address. `app.nessie.works` stays neutral
and §4.3 still governs it. An explicit theme choice still beats the
organisation's, unchanged.

**Sign-in happens on the canonical origin, and comes back.** A tenant hostname
can never be a registered OAuth redirect target: UOA matches redirect URLs
byte-for-byte and these hostnames are created at runtime. So the visitor is
handed to the product's canonical origin carrying a `return`, and returned
afterwards. Because that address arrives in a URL, it is checked twice before
it is ever stored — its shape (https, no credentials, not this origin), and
then `/api/hosts/resolve`, which answers only for hostnames that really are
tenants of this deployment. Never trust the parameter alone. Return-address validation uses an anonymous
client, just like initial hostname resolution. When handoff redemption is
throttled, restoration waits for `Retry-After` and returns to the canonical
sign-in origin for a new proof; the original 60-second proof is never reused
after that cooldown. The canonical origin must still hold a valid session
before it can issue another proof. Before issuing a return handoff, the canonical
origin resolves the caller’s target team and enters it. A proof-renewal refusal
starts the shared UOA sign-in flow there with that exact team hint. Callback
exchange must finish before tenant navigation; cancellation clears the pending
return so it cannot relaunch sign-in. An already-authenticated tenant that needs
reauthorization returns through the same canonical entry.

## The landing lists the teams you are signed into

`https://nessie.works` (`web/`) opens, for a signed-in visitor, with a "Your
teams" section before everything else: every team the person belongs to, its
organisation, its avatar, and which one the session is on. Signed out, the
section does not exist — no placeholder, nothing that moves.

**The read is `GET /api/auth/landing-teams`, and it admits only the landing's
own origins.** It lives under `/api/auth` because that is the refresh cookie's
path. `NESSIE_LANDING_ORIGIN` is an exact-match list — production is
`https://nessie.works,https://www.nessie.works`, because the landing answers on
both — validated at config load: every entry must be a bare `http(s)` origin,
and a path or malformed entry refuses to start. The route echoes
`Access-Control-Allow-Origin` with the one listed origin the request came from,
never `*` and never the list, keeps `Vary: Origin, Cookie`, and refuses every
other `Origin` with a 403 — the app, tenant hosts and lookalikes such as
`https://nessie.works.evil.com` included. The landing is deliberately **not** in
`NESSIE_CORS_ORIGINS`: that list grants every credentialed route, and this page
needs narrowly scoped reads. The anonymous `GET /api/homepage-region` also
uses this exact landing-origin list on its own response, without credential
permission; it does not expand the API-wide policy. Unset means no landing is admitted and the section never
renders.

**It reads the refresh session without consuming it.** The cookie is shared
with the app; rotating it here would race the app's page-load refresh on the
same family, the failure the section above already avoids. A revoked,
expired, rotated-away or unbindable session answers `200 { teams: [] }`, the
same as no cookie, so anonymous traffic produces no errors.

**Every sign-in the browser holds counts.** A browser signed into several
accounts keeps one refresh cookie per sign-in
([multiple signed-in accounts](../deployment-modes-and-auth-spec/multiple-accounts.md)),
and the landing lists the teams of all of them: a team two of the
accounts share is listed once, and each account's current team comes first.
The reader is the one the app's account switcher uses
(`services/signed-in-scope.ts`), so the two cannot disagree about what a
sign-in reaches.

**The list is the one `/api/auth/me` serves.** Under UOA it is
`loadUoaTeamDirectory` — the bounded in-memory directory, freshness read and
cold-cache fallback — so nothing new is stored. Each entry links to the team's
address from the same UOA lookup `/api/hosts/address` uses, at `/channels`,
where `TenantHostGate` runs the ordinary silent switch; with no address it
links to the app's canonical origin (`NESSIE_ADMIN_PUBLIC_URL`). Without an
IdP the teams are the local membership tree and the active one is the first
membership, which is the team a refresh of that session lands on.

**The wire carries only what is drawn** — label, organisation name, avatar URL,
active flag, link (`LandingTeamSchema`); no ids, no email. Rate limited by
`landingTeamsIp` (docs/rate-limiting.md). The landing's CSP names
`https://api.nessie.works` in `connect-src` and UOA's host in `img-src`.

**Known gap, and why it stays one:** a team with no resolvable address that is
not the active one opens the app on the session's current team; the person
switches from there. The app's own entry points do not have this problem —
they switch before they navigate — but a *link* cannot, and the obvious fix is
the one the section above refuses: putting the team's ids in the URL and
switching on arrival. That is a forced-switch primitive on any origin that
serves it, and the landing is a separate origin whose URLs and logs would then
carry them. Closing this properly means a one-shot, session-bound token the
landing asks the API for — not ids the API volunteers. Native shells are
unaffected: the landing is a browser page and never runs inside them.

## Local development

Ports are unchanged and non-negotiable: API `5454`, admin `5455`.

Vite allows the whole `.localhost` tree, so `http://design.acme.localhost:5455`
exercises the real host-mode path. Chrome and Firefox resolve `*.localhost` to
loopback by themselves; **Safari does not** and needs an `/etc/hosts` line per
host you want to try.

Leave `NESSIE_TEAM_HOST_BASE_DOMAIN` unset locally unless you are specifically
working on host mode — with it unset, `/api/hosts/resolve` answers `null` and
the admin behaves exactly as it always has.

## Organisation continuity through hosted sign-in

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
