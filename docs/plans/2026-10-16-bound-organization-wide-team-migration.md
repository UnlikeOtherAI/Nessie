# Bound organization-wide team preflight and migration

Status: required operator plan; no external UOA memberships are changed by this
document or by the current runtime cutover.

## Contract

`Team.organizationWide` is Nessie-owned and may drive local projections only
for an unbound installation. A bound team's authority is its exact UOA
`externalTeamId` and UOA's live team membership. UOA `/org/me` returns the
authenticated person's team IDs and roles; UOA team-roster endpoints return
the live members and roles of a real team. The local organization-wide flag is
not an upstream team, and the organization roster is not a substitute for a
team roster. Runtime entitlement resolution and roster delivery therefore
fail closed for a bound local team without a verified UOA team binding.

## Read-only preflight

The preflight must be resumable and safe to rerun. It reads each bound
organization and every `Team` with `organizationWide = true`, then validates:

1. The team's `externalOrgId` exactly matches its bound `Organization.externalOrgId`.
2. The team's `externalTeamId` names an existing team in that exact UOA organization.
3. The UOA team roster is fully paged, cursor-progressing, and contains only
   active members for the membership comparison.
4. Local `TeamMember` and UOA-derived `ProjectMember` rows are compared with
   the UOA roster and roles. Each mismatch is reported as a stable subject
   reference and local team id, never as an email or copied profile value.
5. The team anchor, sessions remembering the team, channels, project records,
   and recipient-producing jobs are enumerated so the operator can see which
   product records depend on this team.

The report records a version, organization/team binding, completion cursor,
and page count so an interrupted scan can resume from its last verified page.
It stores no access token, profile fields, or UOA response body. A rerun checks
the binding and membership snapshots again and marks prior differences stale
rather than treating the previous report as authority.

## Operator action and completion

An authorized organization owner resolves each mismatch through UOA's normal
team-management flow. Nessie must not create UOA memberships, copy current UOA
members into a durable compatibility roster, or infer that every organization
member belongs to the team. When the intended upstream team exists already,
reuse its verified `externalTeamId`; do not create a duplicate UOA team.

After the operator finishes, rerun the preflight and require a complete match
between upstream team identity/membership and the intended local product
scope. Then a separate reviewed data migration can retire bound
`organizationWide` projections and any session refresh behavior that relied on
the local flag. It must preserve actual UOA team membership, unbound local
organization-wide teams, genuine project grants, team-owned content, and the
`OrganizationPrincipal` attribution anchor. A failure or interrupted run must
leave the existing data intact and expose which binding or roster page needs
attention; it must never broaden access to make the migration pass.
