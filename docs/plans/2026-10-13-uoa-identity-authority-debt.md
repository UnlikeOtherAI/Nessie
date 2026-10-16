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
anchor containing only the local principal reference and (for bound tenants) the
UOA subject. It carries no membership, role, profile or activation data. The
expand migration backfills it from current membership rows, refuses bound rows
without a stable subject, and keeps it populated through the rolling-deploy
compatibility trigger.

Remaining work removes bound-mode membership and hierarchy projections after
all API, worker, job, realtime, display and UI readers move to the canonical UOA
API boundaries. The attribution anchor must survive membership removal for
product and audit records, but its existence never grants access. Genuine
Nessie-owned project grants remain independent and must be preserved.
