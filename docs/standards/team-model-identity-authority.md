# Identity authority and durable data

## What Nessie must not store

UOA owns identity and the organisation/team hierarchy, so Nessie keeps no second
copy of it: no local authority over an organisation's or team's name and
no second authority over who is in which team. That is the target, not a
description of today — `OrganizationMember`, `TeamMember` and UOA-derived
`ProjectMember` rows still exist and their consumers have not all moved to live
authority. Bound profile fields and copied organisation/team/anchor-project
names are now cleared; those name columns are nullable, and their local values
must not become a fallback for UOA-owned labels. The bounded directory cache
may supply a recently verified label; a cold or unavailable directory must be
surfaced as unavailable. Database guards prevent bound organization, team, and
team-anchor labels returning while preserving product project names. The binding keys (`Organization.externalOrgId`,
`Team.externalTeamId`, `User.uoaSub`) are not duplication — they are what makes
asking UOA possible. The remaining consumer cutover and membership cleanup are
in the plan above; [Clients/SMS authority](../testing/clients-sms-production-provider.md)
uses live exact-team proof.

The first identity-read migration slice is deliberately narrower than that
target. In a UOA-bound organisation, legacy `GET /api/users` now reads the live
ACTIVE UOA organisation roster through the current actor's subject assertion,
paginates it to completion, and joins only product-owned fields by
`User.uoaSub`. Its 30-second in-memory display cache is scoped by organisation,
actor, active team and credential epoch; it has entry and total-member bounds,
coalesces same-key misses under a bounded in-flight set, prevents invalidated
loads from refilling it, never serves expired data after an upstream failure,
and is never an authorization input. A missing legacy subject binding is a migration error,
never an email/name join. The unbound organisation retains the local route.

`GET /api/users` is the people directory every addressing doorway is built on
(DM picker, sidebar, search, mentions, project and watcher pickers), so any
authenticated member of the organisation may read it; the response, not the
door, is shaped by role. An owner receives the management record. Everyone
else receives `toMemberDirectoryView` (`api/src/services/users.ts`): id,
display name, email, organisation role, avatar sources, active status and
timestamps, with deactivated people omitted, `deactivatedAt` never sent, and
`channelIds` narrowed to channels the viewer shares. That view is rebuilt
field by field so a new owner-record field never reaches members by default,
and it adds no local profile copy — in a bound organisation it is the same
live UOA roster read.
Other renderers and authorization checks still read the mirrors/projections
named above, so this slice does not complete the authority migration; the
audited sequence and upstream blockers are recorded in the unification plan.

### The people read model: `GET /api/people`

Admin › People reads one route at both of its scopes:
`GET /api/people` (the organisation's roster, each person with their teams and
their role in each) and `GET /api/people?team=<id>` (one team's roster, each
person with their role in it) (`api/src/routes/people.ts`). Which source
answers is the organisation's binding, as everywhere else in this document:

- **Bound:** the provider's roster, relayed with the caller's own subject
  assertion — the organisation's behind the live administration standing
  (`requireOrganizationAdministrator`, shared with the member routes in
  `organization-roster-access.ts`), a team's with no local gate in front, so
  the provider decides whether this person may read that exact team. The
  provider's organisation roster carries no teams, so each person's teams are
  the organisation's team rosters read with the same assertion
  (`uoa-team-memberships.ts`); a team the caller may not read adds nothing
  rather than failing the rest, and an outage fails the read rather than
  answering with fewer teams. That map is held in process memory only, in the
  one live cache every relayed identity read uses (`uoa-live-cache.ts`, which
  the `GET /api/users` directory above now shares): keyed by organisation,
  subject, active team, credential epoch and the team list, 30 seconds,
  bounded, never an authorization input, and dropped by every roster write on
  the member routes. A second API instance holds its own and forgets it within
  the same 30 seconds — the trade-off the identity directory already makes.
- **Unbound:** the install's own `OrganizationMember` and `TeamMember` rows,
  its teams being the organisation's non-system ones (`organizationTeamsWhere`,
  the definition `GET /api/teams` also reads). The organisation's roster
  answers a local owner or admin; a team's, the team's own members and the
  organisation's owners and admins. Every local management write uses `requireOrgAdmin`,
  matching the page’s `permissions`. Owners and admins have the same product
  authority; self-role changes remain refused and every Owner is protected from ordinary
  role changes and deactivation. Only an Owner's explicit handover changes ownership.
  Adding somebody to a
  team they are already in (`POST /api/teams/:teamId/members`) is
  `409 USER_ALREADY_IN_TEAM`, never the unique index surfacing as a 500, and
  Add to team reads its lists again when it gets one.

A team named by `?team=` must be one of the organisation's own, never a
system team: anything else is `404 TEAM_NOT_FOUND` before a request leaves for
the provider, never a fall-back to the team the session is working in. The
team member routes (`/api/team/members*`, `/api/team/invitations*`) take the
same `?team=<id>`, so a change made from a team's roster reaches that team; the
provider authorises each target as before, and the audit entry names it
(`metadata.targetTeamId`), since the entry's own team column is the actor's
working team. A team's automatic access rules (`/api/team/automatic-membership*`)
take it too, so People offers a team's Automatic team access tab on every team
the viewer administers: the provider is asked whether the caller may add
members to that exact team, a rule is only reached through the team it
belongs to, and the rule's own audit entries already name its team. With no
team named they all act on the working team, as they always have
(`api/src/routes/team-target-query.ts`).

### Nessie policy may decide placement; UOA still authorizes it

There is exactly one place where a Nessie-side rule causes someone to join a
team: **automatic team access by DNS-verified email domain**
([docs/plans/2026-09-04-automatic-team-membership-by-verified-domain.md](../plans/2026-09-04-automatic-team-membership-by-verified-domain.md)).
It does not contradict the rule above, and the distinction is the whole reason
it is allowed to exist:

- Nessie holds the **policy** — which domain, proven how, placing people into
  which teams, audited here.
- UOA holds the **membership and its authorization**. Every grant is a relay to
  `addTeamMember` carrying a fresh, 60-second org-scoped subject assertion for
  the administrator who authorized the rule, so UOA re-resolves that person's
  live organisation membership and role before every write. A demoted or removed
  administrator's rule stops granting upstream, without Nessie noticing first.

Two consequences bind any future change here. **Backend mode is not an option**:
the subject assertion is the *entire* authorization of `POST /api/team/members`
— the local owner/admin gate in front of it (§"Who may ask, and who authorizes
it") is a consistency check on who may ask, not a substitute — so relaying with
the domain-hash bearer alone would remove the real check and rebuild a weaker
one on the durable `TeamMember` copy this document requires the migration to
remove.
The automatic-membership grants do not pass through that route at all: they call
`addTeamMember` directly with the authorizing administrator's own assertion.
And **no automatic path may name a role or remove a membership**: membership is
read first and the add is skipped when the person is already there, so a team
owner is never demoted, and narrowing or disabling a rule stops future grants
and nothing else.

### Organisation ownership handover

Admin and Owner share management powers. Owner rows cannot be removed,
deactivated or changed through ordinary membership routes, and generic role
pickers exclude Owner. Admin → People offers **Hand over ownership** to the
current owner for another active member. `POST /api/organization/ownership-transfer`
takes `{ memberId }`: the provider subject in a bound organisation or the local
user id in an unbound install. UOA-bound handover uses the caller's fresh subject
assertion and UOA's canonical ownership transaction, with `previousOwnerRole: admin`;
Nessie never writes bound membership rows. Unbound handover atomically promotes
the recipient and demotes the caller to Admin, rechecking live standing under
ordered locks. The UI refreshes the outgoing owner's session after success.
