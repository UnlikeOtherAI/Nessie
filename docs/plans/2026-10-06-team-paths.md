# Teams in the path, organisations in the subdomain

Decided by Ondrej on 2026-10-06. Replaces the two-label team address in
[docs/standards/team-hosts.md](../standards/team-hosts.md); that file is
rewritten as the phases below land, and stays the rule until then.

## The decision

```text
https://<organisation>.<base domain>/<team>/<screen…>
              e.g.  https://acme.nessie.works/design/channels/123

https://<organisation>.<base domain>           the organisation's front door
https://app.<base domain>/<screen…>            unchanged: the session's team
```

One subdomain level, for the organisation. The team is the first path segment.
`<team>.<organisation>.<base domain>` stops existing; nothing redirects it
(greenfield: no address in use has to be preserved).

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

**`app.<base domain>` is unchanged.** No team in the path; it serves the
session's current team. Native shells stay on it, and it remains where a team
with no address opens.

**An unknown team path and a team the reader is not in look the same.** The
organisation's sign-in for nobody signed in; one "cannot open this for you"
page for everybody else. Saying "no such team" would let anybody learn a
customer's team names by elimination, which the standard already forbids.

**A team whose slug is a root-level static name has no path address** and opens
on `app.<base domain>`, like any team with no address today. The names are the
ones nginx and `admin/public/` serve without a dot: `assets`, `healthz`,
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

Each is one pull request, green on its own.

1. **API.** One-label tenants only in `parseTenantHost`, CORS admission and
   `tls-check`. `/api/hosts/team?host=&team=` resolves a team by its
   organisation and slug, membership-checked as now; without `team` it keeps
   answering the caller's only team. `/api/hosts/address` and the landing's
   links answer `https://<org>.<base>/<team>`.
2. **Admin.** Router factory and basename; the gate's path reading and its
   render states; the portal's tiles as plain links; the callers in (3); the
   service worker; the left-behind tab. The Nessie "cannot open this for you"
   page ships here, reachable at any made-up team path under a real
   organisation.
3. **Edge.** Remove the `*.*.nessie.works` block and its on-demand policy.
   Applied by Ondrej or with his approval; the classifier blocks it in auto
   mode.
4. **Standard and runbook** rewritten to the new shape, with the browser suite
   (`test:e2e:tenant-org-address`) walking team paths.

## Not in this plan

- **The wildcard certificate for `*.<base domain>`**, which makes organisations
  unlimited and lets an unknown organisation show a page instead of a browser
  error. It needs either a Cloudflare DNS token and a Caddy build with the
  Cloudflare module, or Cloudflare's proxy in front; that choice is open.
- **Cloudflare's proxy for flood protection.** Team paths make it fit the free
  plan, whose certificate covers one level. The API behind it needs its own
  work: a 125-second response limit, upload caps, and client addresses.

## To check before phase 2

- Whether UnlikeOtherAI itself links to team addresses anywhere (invitations,
  its chooser). Nessie builds every address it shows from
  `/domain/teams/:id/address`, but a link UOA composes would point at a
  hostname that no longer exists.
