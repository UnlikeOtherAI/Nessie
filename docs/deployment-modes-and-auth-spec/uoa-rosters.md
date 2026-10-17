# UOA rosters and invitations

In a UOA deployment, UOA owns human identity, organization and team membership,
team rosters, roles, and invitations. Nessie does not create a second durable
copy or use local membership/profile fields as a fallback. The broader durable
identity boundary and remaining migration status are in the
[identity-authority standard](../standards/team-model-identity-authority.md).

## Live exact-team roster

`GET /api/team/members` resolves the exact bound team and relays its roster
through `@nessie/team-admin`'s `listTeamMembers` with the admitted subject
assertion (`withUoaRosterSubjectAssertion`). The worker's `people_search` uses
the same team-resolution and roster-reader seam; it does not import API
services. UOA-owned display name, email, avatar, and roles are live response
data and may be absent. Nessie matches a person only through an existing stable
subject reference; it does not join by email or name, create a principal just
to display a roster row, or persist the profile fields.

The actor's admitted selected team is a data boundary. An owner or admin in one
team does not receive another team's people by ambient organization context.
Management of a different team must explicitly select that team, then UOA
checks the actor's current authority for that target. Missing identity,
incomplete or mismatched bindings, and UOA refusal fail closed; an outage is
reported as unavailable and never as an empty local roster.

The public `GET /api/people` management surface is separately scoped to either
the organization roster or the explicitly named team roster. It follows the
same UOA authority and stable-subject matching rules; it does not make
`OrganizationMember` or `TeamMember` projections authoritative. See
[`team-model-identity-authority.md`](../standards/team-model-identity-authority.md)
for the cutover plan and the remaining bounded readers.

## Invitations and mutations

The team-member and invitation routes are in `api/src/routes/team-members.ts`.
Nessie relays roster mutations to UOA using the current subject assertion; it
does not issue invitation tokens or host invitation acceptance. Invitation
acceptance remains on UOA. A mutation is authorized against the actor's
selected team and the target's UOA subject, never a local user ID or an
IdP-asserted email.

An already-accepted invitation is a conflict because the person is now a
member; removal is a separate membership operation. Unknown or foreign
invitation IDs are concealed as not found. Upstream refusals remain refusals,
and transport failures remain retryable availability errors.

## Genuine local installs

An unbound local install retains its local roster and local login bootstrap
described in [authentication.md](./authentication.md#43a-local-bootstrap-path).
This branch applies only when the organization has no UOA binding, the team has
no partial UOA binding, and UOA is not configured for the deployment. A missing
session, missing binding, or temporarily unavailable UOA service in a UOA
deployment never enables local identity or membership reads.
