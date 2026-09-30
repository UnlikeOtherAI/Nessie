# Original-authority worker dispatch implementation

This records implementation milestones within the approved isolation plan. It
is not a claim that the complete queue, sweep, API or browser brief has passed.

## Enqueue and runtime ownership

The canonical producer inserts a `TEAM_CONTENT_JOB` in the current signed team
transaction. It obtains the original source grant through the fixed zero-argument
`security.capture_queue_source_authority()` helper in that same transaction.
Neither product payloads nor ambient account selection determine the owner or
source. An idempotency key is unique within organization, team and topic; the
`lock` conflict mode retains the original source rather than replacing it.

`createWorkerDispatchRuntime` registers a fresh, privately held deployment boot.
Queue providers require that genuine runtime; there is no default boot, global
product connection, or tuple-based admission. The control connection returns
fenced reference metadata only. Queue payloads are loaded using the restricted
content pool after refreshing the original opaque receipt and committing its
live admission. Renewals and completion retain that same receipt, nonce, boot,
attempt and source. Errors stored by the dispatch broker are closed lifecycle
reasons, not arbitrary product text.

Every handler receives `runWithFreshClaimAuthority`, which verifies the original
receipt outside inherited request contexts and then installs its fresh exact
team authority. Retired claims cannot reuse that closure. Worker sweep targets
have opaque ids; their physical keys are resolved only in the admitted target
transaction. UUID physical keys reach the scoped continuation only after that
resolution; bigint keys retain an opaque handle and use the fixed resolver. A retired boot invalidates outstanding work before bounded shutdown
drain. Runner discovery returns coarse capacity descriptors through a fixed
admitted operation rather than reading global runner metadata or label prefixes.

## Control cadences and drains

Ten compiled queue topics represent seven product sweep cadences and three
membership relay cadences. `subscribeControlTick` passes only the fixed kind,
receipt, fence and boot metadata. It runs outside both team authority contexts.
An ordinary content subscription refuses these topics. Product continuations
still require their individual fresh target receipts. Membership work uses its
original purpose-bound policy authorizer through AUTH and UOA.

The subscription retains one terminal settle gate across normal completion,
lease loss and shutdown deadlines. Beginning a drain immediately aborts the
handler signal; a successful handler may settle during the grace period. A
forced deadline retires the original receipt and discards later completion. Two
failed renewals abort active work and prevent completion from winning over the
lost claim. A dead-job mechanical continuation can expire only its exact
processing target after the lock and retry budget have expired.

## Current validation and remaining work

The runtime, database and schema TypeScript checks pass. Focused changed-file
ESLint passes. The uncached Turbo runtime isolation task passes 47 checks with
zero skips: shared original-authority cases, actual restricted PostgreSQL
realtime publication/hydration/replay, queue drain/renewal races, and the actual
private worker boot and original-source queue protocol. Identical sibling-team
idempotency keys retain separate payloads, copied claims cannot settle, completed
receipts cannot reauthorize, and revoking the original session while provider
work is pending denies late reads and completion. Content-free ticks have
neither team context and cannot read product rows. Their original boot, receipt,
fence and nonce remain live only while the database lease is valid. Renewing an
expired receipt, copying its metadata or changing runtimes fails. Reclaiming an
expired unsettled cadence replaces the boot, fence and nonce; the old claim stays
retired through late continuations and shutdown. Frozen offline installation
also passes after adding the memory package's explicit workspace dependencies.

Migrations `20260930130000` and `20260930130100` implement fixed boot, job and
cadence methods. The dispatch login cannot select queue payloads or private boot
tables, or invoke unsigned fixed methods. Job lifecycle methods lock the boot,
then the queue row, then its receipt to avoid renewal/completion lock inversion.
Every proof binds the current deployment generation, original source, attempt,
lease and nonce; authority expiry cannot outlive its source. Retiring a runtime
invalidates claims immediately and keeps one bounded shutdown drain even after
a heartbeat has already retired its boot.

The sweep compiler reads the reviewed manifests and emits 57 literal source
selectors. Discovery reads only declared scalar metadata through column grants;
no provider body or configuration JSON enters its candidate envelope. Mechanical
row policies follow the exact source equality graph and reject sibling rows even
inside the same team. A winning lifecycle transaction records its own revision
or terminal deletion against the private receipt and backend transaction. That
permit expires with the transaction; it cannot be reused by a later caller.

The restricted PostgreSQL tests exercise genuine boot, target discovery and
admission. Push-claim retirement reads/deletes only the expired target, refuses
fresh or sibling targets, refuses unrelated queue effects, and cannot rehydrate
a deleted target. Workflow lease expiry can enqueue only the literal
`workflow.environment.finish` child for its failed instance, inside the winning
terminal transaction. Its payload, retry budget and authorizer are derived from
the instance's original immutable workflow source. A premature call, foreign
instance, human-session caller or later transaction cannot mint that child.
Duplicate handoff remains idempotent within the original team. A ready
environment remains running when its lease expires and receives no workflow
handoff. Only a pending or provisioning environment can take that transition.

The compiler consumes the reviewed literal-value artifact. Compiled UPDATEs
require exact constant values and unchanged non-lifecycle fields; database time
replaces caller clocks. Invalid values are rejected even for an otherwise
permitted column. Uncompiled derivations and INSERT projections remain denied.
Browser expiry and deleted-agent reconciliation discard the provider resource
without capturing its tabs or last content.

Migrations `20260930130200`–`20260930130700` implement the fixed sweep registry,
scalar discovery, exact row graph, workflow handoff, original queue-source guard
and original control-tick lifetime. Generated SQL must match the reviewed
manifests; existing committed migrations are never regenerated in place.

Fixed literal INSERT and complex UPDATE schemas for every mechanical kind,
configured source progress, runner/replay lifecycle proofs, full concurrent
claim coverage, whole-worker build and production cutover proof are still
required. Those gaps keep the full backend release from being deployment-ready.
