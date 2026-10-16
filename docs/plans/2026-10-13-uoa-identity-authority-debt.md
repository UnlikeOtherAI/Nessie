# UOA identity authority migration

Status: foundation implemented; A01 remains open until every bound reader and
writer is cut over and UOA-derived membership rows are removed. The personal-
inference implementation reads only stable UOA references and live API-backed
authority. It must not depend on durable profile or membership copies.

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
imports, agent browser principals and logins, mailbox connections, personal
browser access grants, and local inference custodians. These relations preserve
attribution only and do not grant access.

Remaining work removes bound-mode membership and hierarchy projections after
all API, worker, job, realtime, display and UI readers move to the canonical UOA
API boundaries. The `organization_members` table and its role/deactivation
consumers are still present; the attribution FK cutover does not remove them.
The attribution anchor must survive membership removal for product and audit
records, but its existence never grants access. Genuine Nessie-owned project
grants remain independent and must be preserved.
