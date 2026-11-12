# The people directory

Part of [the team model](../team-model.md).

Admin › People reads one route at both of its scopes:
`GET /api/people` (the organisation's roster, each person with their teams and
their role in each) and `GET /api/people?team=<id>` (one team's roster, each
person with their role in it) (`api/src/routes/people.ts`). Which source
answers is the organisation's binding, as defined in the team model:

- **Bound:** the provider's roster, relayed with the caller's own subject
  assertion — the organisation's behind the live administration standing
  (`requireOrganizationAdministrator`, shared with the member routes in
  `organization-roster-access.ts`), a team's with no local gate in front, so
  the provider decides whether this person may read that exact team. The
  provider's organisation roster carries no teams, so each person's teams are
  the organisation's team rosters read as the same person, each assertion built
  from the route's own relay deps, assurance resolver included
  (`uoa-team-memberships.ts`); a team the caller may not read adds nothing
  rather than failing the rest, and an outage fails the read rather than
  answering with fewer teams. That map is held in process memory only, in the
  one live cache every relayed identity read uses (`uoa-live-cache.ts`, which
  the selected-team `GET /api/users` directory also shares): keyed by organisation,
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
