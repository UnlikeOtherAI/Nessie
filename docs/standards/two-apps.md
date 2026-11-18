# Two apps, one sign-in

Part of [team hosts](team-hosts.md#two-apps-one-sign-in), beside
[a family has no address of its own](team-hosts.md#a-family-has-no-address-of-its-own)
and [the family page of the team model](team-model/family.md).

Ruling of 18 November 2026: Nessie Family and Nessie for work share the
sign-in service's identity and nothing a person can see. Where a deployment
has a family address the **family app** is that address under `/app` and the
Nessie Family native app; the **work app** is every other address and the
Nessie native and desktop apps. One library decides, `api/src/lib/app-interface.ts`:

- **A session belongs to one app**, fixed at issuance from where the sign-in
  finished: the redirect the code was bound to (`appOfSignInRedirect`, the
  comparison the hosted page's look uses), or for a password, bootstrap or
  dev sign-in the `Origin` its browser sent (none is work). It is
  `auth_sessions.app_interface` and the token's `app` claim; renewals and
  switches keep the sid, so nothing a client sends changes it. Sessions from
  before this change are work.
- **At the other app's address it is not signed in.** Request admission
  refuses its bearer as missing (`401 AUTH_REQUIRED`); `POST
  /api/auth/refresh` answers its cookie as absent (`401 NO_REFRESH_TOKEN`)
  and rotates, revokes and clears nothing; `GET /api/auth/accounts` and the
  landing leave it out; a handoff never targets the other app's address. The
  address is the request's `Origin` compared exactly; a request with none is
  the session's own.
- **It reaches only teams of its interface.** Admission, which checks the
  selected team before every other arm, treats a team of the other interface
  as one the person is not in; only routes marked `withoutAppTeam` (`/me`, the
  switches, creating an organisation, an invitation's app) serve it, with no
  selected team. `/me` (`scopeMeToApp`), the accounts, the landing, `GET
  /api/teams` and `/api/hosts/address` name only the app's teams; switches and
  invitation acceptance refuse the other's as not found. A family its creator
  has not entered yet counts by their creation record (`readUoaTeamAppInterfaces`).
- **Sign-in in the wrong team.** A local session lands on the person's first
  team of its app. A UOA session lands where the service put it; when that
  team is of the other app, `/me` says `context.outsideApp` and names
  `appTeam`, the one used last in this app or a stable choice, which the
  admin enters (`AppTeamEntry`). With none, the family app asks for a family's
  name and the work app opens Choose or create a team.
- **Made where it belongs.** A new team's interface is the creating session's
  app (`request.sessionApp`), never the request's; a family's invitations
  return to the family sign-in. Push reaches only registrations of the
  team's app (`worker/src/control/push-app.ts`, [web push](../web-push.md)).
- **No family address, no partition**: one app, every team, as before; none
  of these facts is even read (`appsArePartitioned`).

Checks: [family partition](../testing/focused-gates/family-partition.md).


## What is not a session of an app

Paired agents and MCP credentials, API keys, the worker, super-user pages
and the `team:interface` command keep their own rules and are not narrowed.
A paired agent acts for a person in the team its credential names, whatever
app that person uses; it shows nothing inside either app.

## The sign-in service's own pages

UOA's hosted page may show a chooser of teams or organisations and returns
the team the person picked. Nessie applies the rules above to whatever comes
back, so a family sign-in still ends in a family or in none. The chooser
itself cannot tell a family from a work team, so during a family sign-in it
can show the person their work organisations. Closing that needs UOA to
narrow the chooser to teams a product names: Nessie would send, beside its
signed config's family redirect, the UOA ids of the person's teams of that
app (or, more simply, a per-redirect list of the product's team ids it may
offer), and UOA would offer only those and a "Create" that founds one. Until
then a person who picks a work team during a family sign-in lands on the
family app's own choice of family, or on making one.

## Local development

The admin's dev server proxies `/api` on its own address, and a browser sends
no `Origin` on a same-address GET, which reads as "no address". In
production the API has its own address, so every browser request carries
one. The local journey's family proxy stamps its own origin on such a
request, as a browser does across addresses.
