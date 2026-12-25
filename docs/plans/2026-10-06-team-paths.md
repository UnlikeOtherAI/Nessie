# Teams in the path, organisations in the subdomain

Decided by Ondrej on 2026-10-06. Replaces the two-label team address in
[docs/standards/team-hosts.md](../standards/team-hosts.md); that file is
rewritten as the phases below land, and stays the rule until then.

## The decision

```text
https://<organisation>.<base domain>/<team>/<screen…>
              e.g.  https://acme.nessie.works/design/channels/123

https://<organisation>.<base domain>           the organisation's front door
https://app.<base domain>/<screen…>            legacy installed native shells only
```

One subdomain level, for the organisation. The team is the first path segment.
New browser links never emit `<team>.<organisation>.<base domain>`. Legacy
hostnames remain readable until cached clients and native shells have migrated.

## Why

A certificate wildcard covers exactly one label. `*.nessie.works` can cover
every organisation with one certificate, but each two-label team address needs
a certificate of its own, and certificates are rationed: Let's Encrypt allows
50 new ones per registered domain per week, refilling one every 202 minutes.
With teams as hostnames a hosted deployment can onboard about 50 addresses a
week, organisations and teams together. With teams in the path:

- only an organisation ever needs a certificate, and one wildcard certificate
  later makes that zero per customer;
- an unknown team is an ordinary in-app screen instead of a refused TLS
  handshake, so it can be answered with a page;
- the on-demand gate, the dispatcher and the two-label wildcard block at the
  edge all have less to do, and with a wildcard certificate can go entirely.

## The rules

**On an organisation's address the first path segment is always the team.** App
routes never appear in first position there, so a team called `projects` cannot
collide with the Projects screen: it is `/projects/projects`.

**The organisation's root** (`/`) is its front door: a way in for nobody signed
in; straight to `/<team>/channels` for somebody with one team there; the
directory for somebody with several. That is the rule that shipped in #1127,
kept, with a redirect to the team's path instead of serving the app at root.
A team's address therefore never changes when its organisation gains a second
team, which the root-serving version could not promise.

**Updated by Ondrej on 2026-10-23:** shared browser entry is `nessie.works/login`;
authenticated browser screens leave for the verified organisation/team address.
The API stays at one origin. Installed native shells retain their pinned origin.

**An unknown team path and a team the reader is not in look the same.** The
organisation's sign-in for nobody signed in; one "cannot open this for you"
page for everybody else. Saying "no such team" would let anybody learn a
customer's team names by elimination, which the standard already forbids.

**A team whose slug is a root-level static name has no path address** and is shown
as unavailable; it never links to an unrelated shared-app session. The names are the
ones nginx and `admin/public/` serve without a dot: `assets`, `admin-assets`, `healthz`,
`licenses`, and `api` (the dev proxy). Every other static file has a dot, which
a slug cannot contain; keep it that way.

## What the audit found (2026-10-06, `admin/src` at `8933408c2`)

Already safe: no History API use outside the router; the phone navigation
stack, titles, tabs and prewarm all read the router's location; the native
bridges pass router-relative paths; nginx already falls back to `index.html`
for any path; assets are referenced absolutely.

To change:

1. **The router is a module singleton with no basename**
   (`admin/src/router.tsx:166`). It becomes a factory called once the gate
   knows the prefix. A switch to another team is a document navigation, as it
   is between hosts today, so the basename never changes within a document.
2. **Tenant identity is the hostname alone** (`facades/team/tenant-host.ts`,
   `TenantHostGate`). The gate reads the first segment on an organisation's
   address and asks `/api/hosts/team` for that team.
3. **Raw-location callers that would double or drop the prefix**:
   `lib/external-auth.ts:109,118` and `NewsNotificationBridge.tsx:36`
   (`returnPath` from `window.location.pathname`); copy-link builders
   `CommsReader.tsx:105` and `finder-menu-context.ts:70-72`;
   `AgentModelField.tsx:74` (`window.open('/settings/…')`);
   `PageHeaderMenu.tsx:43` and `screen-bar-actions.ts:29` (raw hrefs);
   `tenant-navigation.ts:94,107,168` (drops or carries the path);
   `TeamProfilePage.tsx:144` (help text says the team is a subdomain).
4. **The service worker** (`admin/public/sw.js`): notification clicks build
   root-absolute URLs (`:142,150,155,309`), so a click on an organisation's
   address would open an unprefixed path. One worker and one push subscription
   per origin, owned by user id; read `api/src/realtime/notification-delivery.ts`
   before designing this.
5. **One session per origin.** The bearer lives in `localStorage` and nothing
   listens for another tab changing it. Two teams of one organisation in two
   tabs share a sign-in; the tab left behind keeps its token until its next
   refresh and then receives the other tab's team. The gate must notice that
   the session has left the team its path names and reclaim it when the tab is
   in front. This already happens between team hosts, only later.

## Phases

Each is one pull request, green on its own. The API and the admin deploy
together but browsers keep an old bundle until they reload, so **nothing an
earlier bundle asks for is taken away before the edge stops serving it**: the
path form is added first, and the hostname form is removed last.

1. **API, additive** (#1137). `/api/hosts/team?host=&team=` resolves a team by
   its organisation and slug, membership-checked as now; without `team` it
   keeps answering the caller's only team. `/api/hosts/address?shape=path`
   answers `https://<org>.<base>/<team>`. The hostname shapes keep answering.
2. **Admin (implemented).** Router factory and basename; the gate's path reading and its
   render states; the portal's verified team-entry actions; the callers in (3); the
   service worker; the left-behind tab; the landing's links in path form. The
   Nessie "cannot open this for you" page ships here, reachable at any made-up
   team path under a real organisation.
3. **Edge, and the hostname form's removal.** Remove the `*.*.nessie.works`
   block and its on-demand policy, then one-label tenants only in
   `parseTenantHost`, CORS admission and `tls-check`, and `shape` gone from
   `/api/hosts/address`. The edge change is applied by Ondrej or with his
   approval; the classifier blocks it in auto mode.
4. **Standard and runbook (implemented)** rewritten to the new shape, with the browser suite
   (`test:e2e:tenant-org-address`) walking team paths.
5. **Cloudflare in front of organisation addresses**, last. See below.

## Phase 5: one certificate for every organisation

Cloudflare's free plan already holds an active edge certificate for
`nessie.works, *.nessie.works` (read from the zone on 2026-10-06; every record
is DNS-only today). Proxying the one `*` record therefore gives every
organisation address, real or made-up, a publicly trusted certificate, with no
Caddy build, no DNS-01 and no token on the server. An unknown organisation
reaches the app, which can answer with a page.

Only `*` is proxied. `api`, `app`, `www` and the apex keep their own records
and stay direct, so **no API traffic passes through Cloudflare** and none of
its proxy limits (a 125-second response limit, upload caps, client addresses)
apply. Mail is unaffected: the MX points at another domain. Flood protection
covers organisation pages only until the API is moved, which is its own work.

At the origin, the `*.nessie.works` block stops issuing on demand and serves a
Cloudflare origin certificate from disk. Two traps, both measured on
`caddy:2.11.3-alpine` with a stand-in certificate:

| Origin certificate names | Our hosts carry the stanza | `api` / `app` / `www` | apex |
|---|---|---|---|
| `*.nessie.works`, `nessie.works` | yes | own certificate | **origin certificate** |
| `*.nessie.works`, `nessie.works` | no | **origin certificate** | **origin certificate** |
| `*.nessie.works` only | yes | own certificate | own certificate |

- **The origin certificate names the wildcard only, never the apex.** Browsers
  do not trust an origin certificate, and Caddy prefers a loaded certificate
  that names a host exactly, so one that also names `nessie.works` takes the
  public site down.
- **`tls force_automate { key_type p256 }` stays on our own hosts.** Without it
  they are served the origin certificate too. It is already there, for the
  on-demand reason; this is a second one.

Order matters, which is why this is last:

- Proxying `*` breaks every two-label team address at once (Cloudflare's
  wildcard record answers at any depth, its certificate does not), so phases
  1–3 land first.
- Until the app answers an unknown organisation with a page, a made-up
  hostname would show the ordinary sign-in screen, so that page lands first.

Cloudflare changes, each needing Ondrej's approval when the time comes: an
origin certificate from a key generated on the server; SSL mode Full (strict);
email obfuscation off and browser cache TTL set to respect the origin, since
both rewrite what the admin serves; then the `*` record to proxied.

The credential available is a global account key. Use it from a session for
the calls above and store it nowhere; anything that must live on a server or
in CI gets a token scoped to this zone instead.

## Not in this plan

- **Cloudflare in front of the API.** Flood protection for the part that
  matters most, and it needs its own work first: the response limit against
  long requests, upload size, and reading the client's address from
  Cloudflare's header so the API's own rate limits keep working.

## To check before phase 2

- Whether UnlikeOtherAI itself links to team addresses anywhere (invitations,
  its chooser). Nessie builds every address it shows from
  `/domain/teams/:id/address`, but a link UOA composes would point at a
  hostname that no longer exists.
