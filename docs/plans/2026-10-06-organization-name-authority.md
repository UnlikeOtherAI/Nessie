# Organisation name authority refactor

Status: blocked by the UOA provider contract. The implementation branch is a
prototype and must not merge or run its cleanup migration.

## Provider dependency

UOA's `GET /domain/organisations/:id/address` requires a domain-hash bearer
and looks up `{ id, domain }` in `API/src/services/team-hostname.service.ts`.
Backend `GET /org/organisations/:id` and the organisation list are also limited
to the product's client domain. These reads cannot resolve a tenant created on
another product's domain, even when its members legitimately use Nessie.

The existing subject-authorized `GET /org/me` returns `team_directory.orgName`
for the caller's active memberships under UOA's product team policy. This is a
lawful source for session-facing names. It is not a backend grant to read every
organisation, and a store reviewer has no membership in every publisher tenant.

A complete removal requires UOA to expose the name for an explicitly authorized
product/organisation relationship or a publisher-approved public organisation
label. Stable ids alone, Nessie membership projections and the product's
`all_active_memberships` policy must not grant a global organisation directory.
The provider must define and enforce the relationship and revocation rules before
Nessie consumes the endpoint. Do not widen the existing hostname endpoint.

## Intended Nessie change

Read signed-in organisation labels from UOA through the caller's subject context.
Use the provider's new lawful label contract for cross-tenant Agent Store public
publisher names, review names and background label consumers. Keep access checks
independent and fail closed. Optional labels can be omitted when the wire contract
allows it; missing names cannot suppress budget enforcement or task execution.

The shared display cache should hold at most 1,000 organisation ids for 60 seconds,
coalesce concurrent reads, never serve expired data after a provider failure and
invalidate after rename. An older in-flight read must not restore invalidated data.
Scope any subject-authorized cache by the identity/epoch needed by that contract;
a display cache is never an entitlement authority.

Only unbound installations persist `Organization.name`. Bound provisioning,
login, rotation and rename must never mirror it. Make the column nullable, clear
all bound values and enforce a local-only CHECK. Register the cleanup migration
in the existing incompatible-migration manifest so old API and worker processes
are drained before migration. Recover by rolling forward or restoring the normal
predeployment backup before an old release starts, never by recreating mirrors.

Consumers include organisation settings, auth membership/switcher responses,
billing, executor pairing, Agent Store catalogue/review/publish identifier checks,
internal-event labels, budget alerts and instance-brand CLI output. Update bound
fixtures for the authority constraint and preserve local-install names.

## Verification

Verified by reading UOA route guards, service predicates and team directory policy:
the cross-domain provider dependency above is real. The prototype Prisma schema
was generated successfully. Migration history/manifest lint and its seven tests
passed. Selected production-source lint passed after formatting repairs. A full lint
and focused Turbo gate remain pending. The bounded Turbo typecheck completed
34 tasks, including team-admin, then failed in unchanged worker compaction code:
`@deep/agent` could not be resolved and its test callback had an implicit-any
error. The API typecheck did not run after that dependency failure. Existing unrelated fixture long-line
lint findings are not evidence that the new contract is correct.

Regression cases prepared: 100 concurrent plus 100 sequential fresh reads cause
one upstream request; expiration causes another; bound inputs ignore a historical
mirror; local names cause no provider request; expired data is not served after an
outage; invalidated in-flight reads cannot repopulate the old value; LRU eviction
respects the hard cap. These cases have not yet run. No real-provider latency or
cross-domain flow pass is claimed. No database migration or production operation
has been executed. Complete focused Turbo tests with DATABASE_URL, migration
cleanup/constraint coverage, UOA outage tests and rendered organisation flows only
after the lawful provider contract is available.
