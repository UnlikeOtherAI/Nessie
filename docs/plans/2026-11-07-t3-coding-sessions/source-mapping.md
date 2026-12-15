# Admitted source roots and native associations

This is the machine-only Prisma interface for T04 capture, T07 claims and T08
catalog consumers. Migration `20261108002000_t3_admitted_source_roots` extends
the immutable foundation. It grants no read, writer, provider or handoff
authority. Every transport slot remains unbound.

The [T04 source checkpoint](retained-import.md) implements the separate local
capture journal and normal-engine consumer. Its physical-resource and original
human continuity producers, and T07's server claim/publication transaction, remain
required and unbound; local completion never certifies this server catalog.

## Explicit source admission

The executor must prove a physical source root through its admitted local
resource boundary. The server stores an opaque `physicalRootKey`, never a path,
profile, credential home or copied human identity. A normalized path or wire
environment ID alone cannot supply that proof.

`ExecutorT3SourceRoot` uses `(executorId, physicalRootKey)` as its primary key
and binds that physical identity immutably to one existing environment.
Several roots on one computer are supported. The environment's existing opaque
route and executor binding stay unchanged.

`ExecutorT3SourceRootAlias` uses `(executorId, admittedRootKey)` and references
one physical root. `admittedRootKey` is an explicit resource-admission reference.
Two admitted paths proven to refer to the same physical root create two aliases
pointing at the same root record. Neither record can be rebound by an update.
Importers reject conflicting alias reuse and preserve earlier evidence.

Register roots before materializing app mappings. A second distinct physical
root with the same environment ID records both candidates and atomically sets
`ExecutorT3Environment.sourceConflict`. Registration serializes on the existing
environment row. Conflict evidence is sticky: ordinary updates cannot clear it.
An unavailable or removed candidate cannot elect a winner. There is deliberately
no automatic reconciliation API. T04/T07 must refuse import into the existing
`(executorId, environmentId, threadId)` index or writer claim while that
environment conflicts, retaining the known catalog with its conflict reason.
Reconciliation requires an explicit future admission decision; no UUID, path or
original identity is rewritten to satisfy the index.

`ExecutorT3SessionSource.physicalRootKey` starts null for existing rows. No
migration infers it from `sourceStorageKey`, title or folder. Its first assignment
requires exact importer evidence and matching executor/environment; the database
then refuses reassignment. Original thread/session/storage keys remain immutable.

## Capture and completeness

The root stores `availability` (`available` or `unavailable`) and opaque
`captureGeneration`. T04 allocates a fresh generation for a consistent capture.
`catalogCompleteGeneration` and `legacyHydratedGeneration` are nullable completion
evidence bound to that generation. Catalog completion requires legacy hydration
completion too. Interrupted work leaves these fields null and retains unseen
app identities and aliases.

Each source has `captureGeneration` and `legacyHydratedGeneration`. Hydration
requires an admitted root and equality with both source and root generations.
Changing the root generation clears both root completion markers and all its
source hydration markers in the same transaction. Changing a source generation
clears its own hydration marker. A caller records completion in a subsequent
write after actual hydration finishes. T04 must invalidate its local
confirmed-transcript cache at the same generation boundary.

T04/T07 must serialize source attachment and hydration completion with root
capture changes, then recheck the current generation inside that transaction
before publishing readiness. Do not rely on trigger invalidation alone for a
concurrent first source insert. Include a two-connection race between hydration
and capture advancement; the serial upgrade fixture below does not prove it.

A current complete catalog requires no environment conflict, an available root,
a nonnull generation and both root completion markers equal to it. Otherwise
expose stale/incomplete state and retain known entries. Availability loss retains
previous capture evidence. Home, search, suggestion scanners and filtered pages
cannot mark completion. Reconcile every admitted root before claiming a complete
computer catalog.

### Passive read admission ports

The [original-owner preflight and evidence gap](retained-owner-admission.md)
define the finite selected-team check and refusal boundary. Current entitlement
never supplies original historical ownership; positive leases remain blocked.

T04's planned local adapters require two distinct producers. Both production
bindings remain unavailable; these names define an owning seam, not a new
transport or a completed import capability.

`AdmittedT3SourcePort.withReadonlySource` holds a supported read-only SQLite
handle together with the admitted physical root, database/WAL, alias,
replacement and environment-identity lease. Recheck that lease during the
transaction and before completion. The authoritative v2 or sole-legacy role
must follow verified configured storage and schema evidence.

`RetainedOriginalOwnerPort.withReadScope` requires original human/session/
source continuity and current same-person read admission. Its in-process lease
binds the actor, executor, physical root, environment, original thread, capture
generation, original ownership generation and `retained-history-read` purpose.
Its canonical producer recognizes the physical producer's exact live recheck
function; an arbitrary callback cannot establish resource admission.
An admission reference and expiry are metadata, not sufficient bearer authority.
Recheck the lease at history/capture page boundaries and before publication,
honoring the canonical bounded read freshness of at most 60 seconds and current
revocation. Serialized references cannot reconstruct it. Read admission grants
neither execution control nor custody renewal.

Expiry, revocation, replacement or a generation mismatch leaves capture
incomplete. Preserve the prior catalog while applying current access checks.
The actual owner-specific retained-history producer and committed admission
wire remain dependencies of T03C/T04/T05; a managed-start receipt cannot stand in
for missing native continuity evidence.

## Native associations and original lifecycle

The shared user-facing catalog distinguishes T3, native Codex and native Claude
as sources independently of the provider used by a turn. Catalog keys, cursors,
deep links and client caches must retain source plus admitted computer/root and
exact original identity. A native alias is a relationship, not a replacement
primary identity. A T3 thread remains in the T3 catalog when its native alias
also appears under Codex or Claude; linking it never imports the other row's
access rights or merges transcripts. See the
[three-source scope](overview.md#session-sources).

The alias primary key is `(executorId, environmentId, threadId, driver, nativeId,
continuationHomeKey, historyHomeKey)`. A nonunique index on `(executorId,
environmentId, driver, nativeId, continuationHomeKey)` returns every association.
Two pre-existing app threads can retain one shared native continuation home and
distinct overlay history references. Distinct continuation homes remain distinct.
Identity fields cannot change.

Resolve aliases as a candidate set, never `findFirst` or latest-directory wins.
Several app identities for one canonical home represent ambiguity. They grant
no permission to merge histories, elect a writer or create another native owner.
Continuation requires the existing explicit stopped-owner/custody handoff.

`ExecutorT3SessionSource.sourceState` starts `unknown` until explicit capture
records original `active`, `archived` or `deleted` evidence. Archived and deleted owners retain aliases for exact discovery
and collision checks. Deleted is a tombstone and cannot return to active or
archived. It grants no display entitlement, live callback or takeover proof.
Consumers preserve nondeleted orphans and check current selected-team authority
for each surfaced app identity independently.

## Verification boundary

`test:t3-session-source-mapping --filter=@nessie/api --concurrency=1` runs the
actual immutable foundation followed by the additive migration against existing
synthetic associations in a rollback-only PostgreSQL schema. It requires a
disposable target already migrated through this revision, exported `DATABASE_URL`,
`TZ=UTC` and `T3_SESSION_PSQL` when psql is outside PATH. It exercises real SQL
association, conflict and generation constraints. Prisma schema validation
checks the declared model interface separately. Importer, runtime admission,
retained-history, provider and UI acceptance remain separate obligations.
