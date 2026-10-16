# UOA identity authority migration

Status: identity/attribution foundation and hierarchy-label cleanup are
implemented. A01 remains open until every bound reader and writer is cut over,
UOA-derived membership/role rows stop being written and are removed, and bound
hierarchy access has no durable projection. The personal-inference
implementation reads only stable UOA references and live API-backed authority.
It must not depend on durable profile, membership, role, or hierarchy copies.

The foundation changes `User.email` and `User.displayName` to nullable local-only
fields, removes UOA profile writes and the profile mirror service, and resolves
`/api/auth/me` profile data through the bounded UOA identity directory. Its
immutable migration clears UOA profile values and local credentials from bound
principals. UOA subject, organisation and team identifiers remain stable
references. An unresolved UOA profile is nullable in the response; it never
falls back to a previous local copy.

The foundation also adds `OrganizationPrincipal`, a stable product attribution
anchor containing only the local principal reference and (for bound tenants)
the UOA subject. It carries no membership, role, profile or activation data.
The expand migration backfills it from current membership rows, refuses bound
rows without a stable subject, and keeps it populated through the rolling-deploy
compatibility trigger. Bound tenant and principal subjects are immutable and
must match; a tenant with local principals cannot be silently bound to UOA.
UOA sign-in materializes a separate tenant by stable external organization id.
Converting an existing local tenant requires an explicit future migration with
verified subject mapping; matching local email addresses is not an identity
proof.

Product-owned foreign keys now target that anchor, preserving owner and actor
attribution when UOA membership changes. The cutover covers agents, model
subscriptions, scoped settings, cloud browser connections, browser cookie
imports, agent browser principals and logins, mailbox connections, and local
inference custodians. These relations preserve attribution only and do not
grant access. The historical browser personal-access-grant table was dropped
before this cutover and is not in the current FK inventory.

Bound organization, team, and team-anchor project names are nullable and contain
no copied or generated fallback label. The hierarchy-name migration clears
previous UOA names while preserving unbound names and genuinely Nessie-owned
project names. Login, token refresh, and rename return UOA's live names or keep
them in the bounded in-memory directory cache; a cold cache never reconstructs
the provider directory from local membership rows. The same migration is
registered as deploy-incompatible because old API replicas require and rewrite
copied labels during the migration window. Bound consumers must return an
explicit unavailable result when no live or fresh cached UOA label exists.
Database checks prevent bound organization/team labels from being written
again; triggers also prevent a bound team's anchor project from reacquiring a
copied label while preserving names on genuine Nessie projects.

The anchor-project cleanup follows the historical materialization contract:
`team-target.ts` created a new project and then a team that referenced that
project, while `createTeamEnvironmentInTransaction` created the project first,
bound its `team_id` back to the newly created team, and was also used by the
UOA organization-wide-team path. No production path was found that binds an
existing user-created project to a UOA team. The migration refuses a bound
team whose referenced project is owned by a different team or is shared by
multiple bound teams; it changes no labels before this preflight succeeds.
The full baseline upgrade test exercises a named product project in the same
bound team as the separate anchor, plus a contradictory cross-team anchor that
must roll the migration back before labels or nullability change.

The API selected-team admission no longer treats `Team.organizationWide` as a
bound membership grant. A bound team requires its exact verified
`externalTeamId` in the current UOA roster, even when the Nessie sharing flag
is set; a missing binding fails closed. UOA has no matching org-wide field.
Operators must preflight each legacy bound org-wide team against a current
UOA directory, confirm a unique one-to-one team id, then manage its members in
UOA. No bulk UOA membership mutation or local identity guess is part of this
cutover.

The next API/browser slice also removes durable invitation label snapshots.
Migration `20261016130000_uoa_invitation_attention_references` scrubs existing
`UserAlert` metadata to stable invite/org/team references and prevents those
alerts from regaining UOA labels, inviter identity or expiry. Browser read
snapshots are disabled for UOA sessions; the v1 cache key is retired, and the
remaining local read cache excludes profile and hierarchy-label DTOs.

Remaining work removes bound-mode membership and role projections after all
API, worker, job, realtime, display and UI readers move to the canonical UOA
API boundaries. The `organization_members`, `team_members`, and UOA-derived
`project_members` rows and their consumers are still present; the attribution
FK cutover and label cleanup do not remove them. The upstream contract for
bound `organizationWide` teams is now explicit: the flag never grants UOA
membership, and bound access requires the exact live UOA team binding. The
read-only operator preflight and resumable mapping are recorded in
[`bound organization-wide team migration`](2026-10-16-bound-organization-wide-team-migration.md).
Final membership-row contraction must preserve local projections only for
unbound local organization-wide teams.
The attribution anchor must survive membership removal for product and audit
records, but its existence never grants access. Genuine Nessie-owned project
grants remain independent and must be preserved.
