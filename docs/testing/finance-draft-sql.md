# Finance draft SQL truth guards

This is forward-only storage hardening for DDB-04/05 in
[the draft database review](../plans/2026-11-07-clients-finance/build-reviews/drafts-database.md).
It supplements [the draft foundation](finance-drafts.md). PostgreSQL execution
and upgrade verification remain pending the coordinator's exclusive Maxis
reservation. Source changes and authored tests do not complete a product
capability. All 117 central acceptance cases remain unchecked.

## Supported writer and deployment boundary

The supported native writer is createFinanceDraftService: save and delete,
reached through the authenticated draft routes. The service owns current human
custody, explicit Finance permissions, CRM reference admission, files, canonical
commitments and the organisation audit chain. This migration adds no writer,
role, grant, permission default, Prisma field or provider recovery path.

Repository facts at base fe707fb5330d03f6545170323adc940454d15979:

- infrastructure/compose/docker-compose.yml and docker-compose.prod.yml set
  POSTGRES_USER to nessie. The production API and worker DATABASE_URL values
  also use nessie. These source settings do not establish live database grants.
- The three existing Finance migrations create tables/functions/triggers without
  a separate Finance runtime/migration role or Finance-specific GRANT/REVOKE.
  No new privilege split is assumed or introduced here.
- api/src/services/finance-drafts/service.ts calls fenceFinanceDraftReferences
  before lockFinanceDraftTeam for saves. The fence takes the shared endpoint
  advisory lock, then authority and binding shares. The service then takes the
  team advisory lock before the draft mutation and event allocation, and the
  existing audit-chain writer takes the organisation audit lock before commit.
  Delete takes the team lock and does not resolve current CRM references.
- The original-authority and exact-retry fixes at
  48f1740d4ca32e08e2fec476c26a18e24338cd1a are in this base. The namespace
  parser fix at 19ec69e555e27a3146a9f22ca41828926eb663ff is also present.
  This change does not replace or bypass them.

Use READ COMMITTED for the supported native transaction path. The fixture
asserts the database default, and the independent service connection in the
contention test explicitly selects ReadCommitted. This worker has not queried
live isolation, roles, grants or PostgreSQL version. Stronger isolation is not
claimed to refresh a snapshot after an advisory-lock wait.

Privileged direct table DML is a diagnostic/corruption-test interface, not an
alternate authenticated Finance writer. It does not consume human authority,
apply Finance policy, admit canonical references through the complete service
fence or write the application audit chain. Even structurally valid raw DML
therefore proves no authenticated/audited native action. A database owner or
superuser can disable or replace triggers and bypass controls. These guards do
not establish a security boundary against that principal.

## DDB-04: refuse a busy team lock rather than reverse its wait edge

20261108030000_finance_draft_truth_guards replaces the blocking advisory call
inside finance_draft_team_lock with pg_try_advisory_xact_lock. If another
transaction holds the team key, the trigger raises 55P03 immediately. A row
trigger cannot run before a row already locked by its caller. It must not wait
for the team lock while holding that row against the supported service.

The service's existing blocking lockFinanceDraftTeam remains unchanged. Its
trigger invocation succeeds because the same transaction already owns the key.
Two supported native writers still serialize before the draft row and event
allocation; the later writer repeats exact-key/revision and current authority
checks. Event sequence allocation remains ordered within the selected team.

The original binding_fence trigger, its ordering and active-binding shares are
unchanged. For the reported schedule, those shares are compatible with the
service's shares: the direct writer reaches the busy-team test, refuses and
rolls back its own transaction; the waiting service can then finish normally.
The SQLSTATE does not promise the direct caller's attempted effect succeeded.
An aborted transaction must be rolled back, not continued as another action.

This removes the reported row/team wait cycle. It is not a proof that arbitrary
privileged multi-table transactions cannot deadlock. The binding trigger can
still wait on a binding before write_guard runs. Direct namespace-setting,
authority, binding, parent-lifecycle, audit or multi-team lock acquisition can
introduce other orders; the trigger does not acquire the namespace/authority
fence ahead of an already-owned draft row. Maintenance DML must not overlap
these writers without its own reviewed lock protocol. No raw owner transaction
is admitted as a supported financial write by this migration.

PostgreSQL documents the nonblocking transaction advisory function in
[advisory locks](https://www.postgresql.org/docs/17/functions-admin.html#FUNCTIONS-ADVISORY-LOCKS).
This is the basis for the bounded refusal, not a database execution result.

## DDB-05: captured transition, action and payload truth

The existing deferred finance_draft_committed_receipt trigger now validates
its captured NEW/OLD transition. It does not reload the latest draft at commit.

| Actual transition | Required committed action/event | Required event payload |
| --- | --- | --- |
| INSERT of live revision 1 | create / draft.create, contract version 1 | Exact content, preview, validation and referenceObservations from captured NEW |
| UPDATE of a live draft, next revision, still live | save / draft.save, contract version 1 | The same four captured accepted-snapshot members |
| UPDATE from live to tombstone, next revision | delete / draft.delete, contract version 1 | Exactly {"deleted":true}; accepted content, preview, validation, observations and client identity columns remain unchanged |

All receipt/event organisation, team, draft and revision values must match the
captured transition. JSONB equality rejects missing/extra payload members and
changed snapshots. Creation at a later revision or already tombstoned creation
refuses. Existing positive revision progression, no resurrection, active
reference checks, hard-delete refusal and immutable event/operation history
remain in force.

A new deferred finance_draft_committed_operation trigger requires every newly
inserted committed native receipt to have exactly one matching event at commit.
The existing unique operation_id on events supplies the upper bound. The guard
requires create/save/delete, matching kind, scope, revision and contract version.
It does not compare an old receipt to the draft's latest revision/last_receipt_id.
A valid create, save and delete may all occur in one transaction; each captured
transition is checked against its own immutable evidence. Later saves do not
invalidate earlier committed history.

SQL does not recompute input_hash or content_hash. They remain application-authored
SHA-256 commitments over canonicalExecutorJson, using the exported financeDraftHash.
PostgreSQL jsonb::text has a different serialization contract. The SQL guard
checks structural snapshot equality and lineage; the service test checks its
actual event hashes with the application function. A syntactically valid
arbitrary hash is not evidence of an authenticated action, an audit entry or
an externally accepted effect.

Reserved prepared/unknown/reconciliation_required/not_applied rows retain their
existing immutable history and delete barrier. The new committed-event rule
intentionally does not demand events for those sentinels. No supported product
writer creates or reconciles them here. In particular, concurrent arbitrary
owner insertion is not a supported provider-admission/recovery protocol. A
future writer needs its own authority, locking, append-only resolution evidence
and user doorway; this migration invents none of those semantics.

Deferred timing follows PostgreSQL's
[constraint-trigger contract](https://www.postgresql.org/docs/17/sql-createtrigger.html).

## Authored PostgreSQL coverage and anticipated SQLSTATE

api/test/finance-drafts-sql-db.test.ts uses createFinanceDraftFixture, including
the real application human-authority factory, encrypted custody and signed UOA
HTTP fixture. It retains the existing explicit principal grants and canonical
CRM adapter. Only upstream HTTP responses and file bytes are controlled by that
fixture. Raw injections use independent pg connections, not Prisma substitutes.
No immutable history is erased for setup, rollback verification or cleanup.

| Case | Expected result when executed |
| --- | --- |
| Supported service create/save/delete; original receipt replay after delete | Three immutable receipts/events/audit entries; exact actions, snapshots and application hashes; retained tombstone content |
| Live changed-content save paired with a delete receipt; INSERT paired with save; save paired with create; tombstone paired with save | Deferred 23514; full draft/operation/event/audit readback unchanged |
| Mismatched content, preview, validation, referenceObservations, extra event member or tombstone payload; changed content during delete | Deferred 23514 and complete rollback |
| Creation at revision 7 or already tombstoned revision 1 | Immediate 23514; no new draft row |
| Standalone committed operation without an event; updated draft/operation without its event | Deferred 23514; no new operation or revision |
| Updated draft with absent last receipt | 23503, explicitly forcing that FK IMMEDIATE to avoid relying on deferred trigger order |
| Event contract version 2; duplicate event | 23514 CHECK; 23505 uniqueness, respectively |
| Foreign event organisation | Existing P0001 lineage refusal |
| Create/save/delete of another ID in one raw transaction | Commit succeeds; captured snapshots/history survive latest revision 3; zero audit rows demonstrates the raw-DML boundary |
| Unknown sentinel and subsequent supported delete | FINANCE_DRAFT_EFFECT_UNRESOLVED; raw delete transition refuses P0001; unknown row/event counts and original draft stay unchanged |
| Hard delete, resurrection or UPDATE/DELETE of immutable history | Existing P0001; all retained rows unchanged |
| Direct draft-row holder versus two supported service instances | Observe first service blocked by the direct backend via pg_blocking_pids, then a second service blocked on the first's advisory lock; direct UPDATE refuses trigger-specific 55P03 before the 8s lock timeout; rollback releases the row; first service commits revision 2, second returns FINANCE_DRAFT_REVISION_CONFLICT; exactly two receipts/events/audit entries, no 40P01 |

Connections use an 8s lock timeout, 10s statement timeout and 3s connection timeout.
Wait-edge observation has a 4s deadline; test cases have a 30s deadline. The
independent service transaction has a 15s timeout. Every concurrently started
service promise gets rejection handling immediately. Barriers release in finally;
no backend, operation, receipt or failure item is cancelled/deleted to obtain a
pass. Rollback sequence gaps are permitted. Row comparisons cover retained
payloads and metadata, not only counts or assert.rejects.

SQLSTATE names are from PostgreSQL's
[error-code table](https://www.postgresql.org/docs/17/errcodes-appendix.html).
The new 55P03 is distinguished from a lock-timeout error with the same code by
its trigger message and elapsed bound. These are anticipated assertions, not
observed database results.

## Forward upgrade and coordinator commands

Migrations 20261108010000, 20261108015000 and 20261108020000 are unchanged.
The new migration only replaces two trigger functions and adds one function
and deferred constraint trigger. It changes no table columns, payloads, FKs,
bindings, historical events, receipts, grants or Prisma model. Existing valid
service history needs no backfill; a later save/tombstone is checked under the
new rule. The guards apply to new transitions/operations. They do not retroactively
prove older privileged DML, recompute old hashes, repair corrupt history or
supply retention/erasure policy. Preserve and investigate any invalid old rows;
do not rewrite/delete them or edit an applied migration to make deployment pass.

After the coordinator reserves Maxis and a durable exclusive disposable database
whose name contains clients_finance:

1. Transfer this committed revision through Git and inspect checkout status.
   Keep the coordinator's currently frozen job/PG56456 untouched until it
   explicitly authorises a successor verification revision and resources.
2. Export the reserved DATABASE_URL, TZ=UTC and the existing supported hosted
   encryption ring. Apply migrations through the repository's supported
   pnpm --filter @nessie/api exec prisma migrate deploy --schema prisma/schema.prisma
   command. Verify both fresh
   deployment and forward upgrade from the existing 20000 migration; inspect
   migration status/drift without resetting retained state.
3. Run pnpm exec turbo run test:finance-clients --filter=@nessie/schemas
   --filter=@nessie/api --concurrency=1, then pnpm exec turbo run
   test:finance-drafts --filter=@nessie/schemas --filter=@nessie/api --concurrency=1.
   The existing finance-drafts*.test.ts glob includes this new file. Run the
   namespace/drafts gates sequentially; never overlap the ordinary API glob.
4. Record exact revision, host, PostgreSQL version, connection isolation and
   pass/fail/skip counts. Preserve database/log/failure evidence. Confirm the
   observed wait edges and trigger-specific 55P03, not merely elapsed time.

The coordinator owns any shared gate/document wiring and product acceptance.
No server, browser or native change is made here. Tombstone deletion retains
commercial history; this document claims no legal retention period or supported
account/namespace erasure.

## Worker evidence and limits

Authored on Minis/Windows in the exclusive worktree
C:/Users/ondre/.t3/worktrees/Nessie/t3-480b5094, branch
t3/finance-draft-truth-guards, from the exact base above. All writes are limited
to this guide, the new migration and the new SQL test file.

Bounded checks actually run: Node 24.17.0 TypeScript syntax transform and focused
ESLint with this worktree's configuration and existing read-only dependencies.
An initial lint found one long line, which was split; the exact-config rerun
reported one file, zero errors and zero warnings. Final syntax and exact-config
lint reruns passed. git diff --cached --check and Markdown structure lint passed
(the latter read 1,338 tracked Markdown files). Ten in-memory assertions passed
on the source financeDraftHash export with the actual canonicalExecutorJson.
The migration linter's exported statement/deploy-compatibility checks passed;
that is a source check, not SQL parsing. The three old migration blobs match
the base exactly, and the central register still has 117 unchecked/zero checked
cases. These checks are not semantic typechecking or a package/database suite.

Not run: dependency installation, package/Turbo tests, SQL execution, migration
application/upgrade/drift, Prisma generation/validation, database wait observation,
HTTP/server/browser/native flows, production role inspection or provider recovery.
The coordinator has granted no heavy resources. No ChatterBox identity or
reservation is fabricated when native board tools are absent. Unslop was read
through the connected GitHub file reader (blob
354fe6c1020d41673b3615a80cd2da2f74339f18); unauthenticated gh could not fetch it.
