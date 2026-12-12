# Executor session authority checks

Run the registered `test:executor-session-authority` Turbo task on
`@nessie/executor-manage` and `@nessie/api`, and `test:executor-sessions` on
`@nessie/api`, with an exported isolated migrated `DATABASE_URL`, `TZ=UTC`,
the standard encryption fixture inputs and concurrency one. Migrate the
separate worker target from the same revision first. These tests use synthetic
UOA/vault boundaries; they do not authorize live account or retained-session use.

The package gate covers current consumed UOA admission, exact selected team,
opaque custody, private owners and explicit read shares. The API gate covers
both legacy management metadata doors: coding-sessions and access/localMcp.
Computer administration, session reading and Close/input remain independent.
Hydration-time grant/custody loss must remove coding summaries while unrelated
MCP availability, descriptors and computer-management facts survive. Filtering
must not delete retained index history or widen offline/revoked/foreign access.

The bound metadata fixture uses its existing computer administrator and admits
a fresh one-session share through the canonical service. The session-only
member separately proves that a share grants no whole-computer access. No
local membership is inserted to make either read pass.

## Original session storage migration

`20261108011000_executor_original_session_authority` supplies the previously
missing SQL for the existing Prisma owner/admission models and session authority
columns. It adds no identity or membership mirror and backfills no ownership,
subject, generation, first-observation time or view/action provenance. Legacy
NULL rows remain stored and withheld by the existing canonical read predicates.

The accepted pairing owner and accepted start association are immutable;
only owner invalidation may advance. Direct deletion requires deletion of the
executor itself. User subject, org/team binding or project-tenant reference loss
permanently invalidates that generation, including change-and-restore and team
deletion. Pairing retargets require a new executor. Command/binding/source
retention cannot erase the original accepted session association.

New bound shares require exact recipient/grantor subjects and the accepted
session generation. The existing explicit share upsert may renew an invalidated
recipient grant after canonical current actor/recipient checks; it cannot renew
an invalidated owner. No database check substitutes for current UOA entitlement.
Original custody credential expiry or garbage collection does not erase human
read ownership. Current carrier scope changes/revocation/deletion fence execution,
clear viewer demand and pending input, and queue normal owner-scope closes while
retaining the original records. Live credential consumption remains necessary.

The registered package gate includes `executor-original-session-migration-postgres.test.ts`:
real original start/share, immutable records, rejected subject/generation swaps,
change-and-restore denial, unknown historical observation and retained legacy
share denial. Run `test:executor-private-assignments` too for actual current
carrier renewal, token-version fencing, recipient regrant and team deletion.
Qualification must apply the additive migration on both a fresh database and
the predecessor schema with existing unknown rows. These fixtures are authored
but unrun in the source-only worker; the coordinator owns PostgreSQL and compiler
qualification. Actual UOA/browser/native journeys remain unclaimed.

## Reproduced computer-grant write boundary

The private-assignment trigger below was subsequently replaced by additive
`20261108003000_executor_private_assignment_subject_authority`. After all 759
migrations through `11001` applied, the coordinator's original-session test
reached a second obsolete guard: the shared operation-grant trigger still
required `organization_members` at the real whole-suite grant writer.

`20261108011002_executor_operation_grant_subject_authority` replaces only that
trigger function. Executor existence, same-organization agent and updater user
references remain required. A bound organization requires an exact nonempty
UOA organization reference and updater subject; it never reads local membership
or roles. These are structural audit-reference checks, not permission from a
subject. Fresh canonical UOA admission, selected-team scope and explicit private
computer management remain mandatory in the service. An unbound installation
requires an active local organization member whose user has no UOA subject.
The migration creates no grants, backfills no rows and changes no identity store.

The same trigger covers per-operation and whole-suite grants. Capability review
uses `requireManagedExecutor`; whole-suite allow derives keys from the latest
active reviewed descriptor, while revoke covers previously granted keys even
after capability narrowing. No separate capability membership trigger exists.
The separate lifecycle precheck's former membership dependency is corrected in
the source change described below; it requires no SQL migration.

The registered `executor-operation-grant-authority-postgres.test.ts` exercises
the actual empty-mirror enrollment/whole-suite producer, per-operation updates,
prepared confirmation and capability review. It rejects raw/serialized actors,
wrong-team and withdrawn/revoked authority, org admins without a private grant,
foreign agents and malformed audit references. It also checks local membership
and bound/local mode separation. These additional PostgreSQL fixtures are
authored but unrun in the worker; root owns migration, compiler and test runs.

## Lifecycle authority

`requireExecutorLifecycleAuthority` is shared by prepare, confirmation and the
actual mutation. It permits current organization owners/admins to revoke or
remove an executor only within their selected team. This does not confer private
reads, assignments, pause, resume or drain. Actual private administrators retain
their ordinary lifecycle control even with only a member organization role.
The direct producer freshly prepares the original human before the transaction;
consumption holds actor references and checks current custody. Prepared changes
refresh again at confirmation. Unbound installs use active local authority, with
bound/local mode mismatches refused. Existing epoch/session/lease/close fences
and the confirmation requirement are unchanged; no extra factor is required to
disconnect a machine.

`executor-lifecycle-authority-postgres.test.ts` is registered in
`test:executor-private-assignments`. Its actual canonical UOA fixture rejects
every local membership read. It covers owner/admin revoke/remove through the
prepare/confirm doorway without private read access, private-admin control,
demotion/team withdrawal between prepare and confirm, revoked original custody,
wrong team/org, raw/serialized actors and bound/local mode confusion. Local
active membership remains supported. Run it alongside existing lifecycle
lease/close tests when qualifying the package. These fixtures are source-authored;
the worker has not run PostgreSQL, compilers or browser/native flows. The owning
API doorway remains `POST /api/executor-access-changes` and its confirmation
route; no second lifecycle endpoint or authority store is introduced.

## Durable reference invalidation

The coordinator's real private-assignment run after migration `11003` found
three gaps: deleted teams left private assignments active; moving a null-team
placement's `executor_id` did not invalidate the old computer; and a prepared
unassigned target could change subject and restore it before confirmation.

Additive `20261108011004_executor_reference_invalidation` invalidates bound
private assignments before team/project deletion, while their original scope is
still queryable. Effective placement updates watch both `executor_id` and
`team_id`, invalidate both affected null-team computers and never clear an old
tombstone on restoration. Original session owner records retain their exact
generation and references; reference loss cannot turn into a new pairing.

Pending access changes become `rejected` in the same transaction that changes
or deletes their actor/target subject, original team/project/org binding,
computer binding or effective placement. This covers targets with no assignment
row and requires no intervening read. The existing protected `revisions` JSON
supplies exact actor/team/target references; ordinary local preparation now also
captures its stable actor/team reference. No identity, membership, roles or
profiles are copied into a new store. Terminal access changes cannot return to
pending, and original payload, digest, actor, expiry and challenge stay immutable.
Pending review-card token rotation and canonical confirmation still work.

The migration retires existing pending access proposals because their history
cannot prove absence of a prior change-and-restore; it backfills no authority.
People can prepare a fresh proposal through the existing doorway. Completed
history is untouched. This is a database fence, not permission from JSON: fresh
canonical actor/recipient authority and current product grants remain required.

`test:executor-private-assignments` includes
`executor-continuation-reference-postgres.test.ts`: actor/target/team/project/org
change-and-restore, deletion/recreation, terminal and payload mutation denial,
no-op preservation, token rotation, fresh reprepare and immutable consumed
history. Existing real deletion/concurrent-consume/placement fixtures remain,
with added assertions before confirmation and after placement restoration.
Source checks alone passed in the worker; root must apply `11004` and run the
isolated PostgreSQL suite. No compiler, database or installed journey is claimed.

### Earlier V03 evidence

The first V03 run on Maxis reached 11/12 package authority checks with zero
skips. Its new private-assignment fixture insert failed with PostgreSQL P0001,
`private executor user must belong to its organization`, after the fixture had
removed local membership mirrors. The immutable
`20260812110000_executor_persistence` migration's
`assert_executor_private_assignment()` trigger reads `organization_members`
for every user assignment insert/update. Changing the read fixture does not
repair or verify new bound computer-grant writes.

The coordinator must pair fresh canonical UOA actor/recipient admission with an
additive trigger migration and evidence-backed product-grant reconciliation.
Preserve structural tenant/principal constraints and explicit local-install
semantics; never refill membership/profile mirrors, bypass the trigger in a
fixture, or rewrite the committed migration. That write path remains a separate
integration blocker until its real supported interface passes without mirrors.

The same initial run passed the Security subject-migration gate 1/1, zero skips.
Turbo stopped before the API vault/session gates, so those checks have no
verdict from that run. Live UOA/vault/browser/provider and installed-native
acceptance remain separate from these synthetic PostgreSQL checks.

The integrated V03 targets were upgraded from private
`d3e5f6fb84150ba1a0f1c20994dec10bd3de2025` with executor
`2bc2a8411c68908586c6df5d3352fb82506a6d60`. Both isolated API/worker databases
independently report PostgreSQL 16.15, pgvector 0.8.7, pgcrypto 1.3,
pg_trgm 1.6 and all 747 migrations applied. No migration was edited or bypassed.

On that exact pair, the package authority gate passed 12/12 and the API authority
gate passed 7/7, both with zero skips. The broader API session gate passed
119/120: the standing-policy fixture had no canonical session index row for its
MCP summary. The correction first asserts unindexed denial and preserved MCP
availability, then seeds the real index before checking ticket-work metadata.
The corrected broader gate still awaits the coordinator's recheck. See the
[full V03 result record](secret-vault-authority.md#v03-integrated-run), including
the independent vault SQL and declaration-boundary failures.
