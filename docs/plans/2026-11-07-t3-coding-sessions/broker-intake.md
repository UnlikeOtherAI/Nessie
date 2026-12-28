# T3 broker, ordered catalog and signed lane

Status: implemented source checkpoint, not qualified. Migration `20261108005000`
is authored and unexecuted. T08 and T05 producer imports require parent integration;
no sibling source is copied or independently cherry-picked. Native association,
most result projection and the actual held graph/source binding remain unbound.

## Canonical operations and tool contracts

| Operation | Input and authority | Result, delivery and recovery |
| --- | --- | --- |
| `executeT3Operation` | Original finite `ExecutorT3Request`; actual T08 credential lease, every decoded target and command purpose. | Original correlated result/error; durable original command identity and HMAC, transient encrypted delivery. Ambiguous delivery remains unknown; cancellation never claims provider stop. |
| `openT3Subscription` | Original stream request and same current credential/target admission. | Original correlated stream/error, one credit per pull. Abort/return erases demand; reconnect uses original source cursors, never relay ordinals. |
| `exchangeT3Resource` | Original `ExecutorT3HttpRequest`, current resource/target authority. | Original HTTP status/headers/body union. No native conversation DTO conversion. Raw attachment byte transfers remain the resource owner's boundary. |
| `createT3GatewayBinding` | `{prisma,humanAuthority,publicOrigin,encryptionKeyRing}`, actual T08 credential lease, AbortSignal. | Exact gateway `invalidated/current/http/finite/stream/close`. Routing comes from a current signed held-runtime report and source readiness. |
| `exchangeExecutorT3Operations` | Machine-only POST `/api/executor-daemon/t3/operations`, signature domain `t3_operations`, current enrollment/epoch. | Finite offers, frame acknowledgements and credit/hold/cancel controls. Original envelopes, exact frame replay and reader correlation. Not a person/tool endpoint. |
| `checkT3EffectAuthority` | Machine-only POST `/api/executor-daemon/t3/effect-authority`, domain `t3_effect_authority`, exact live offered relay and T08 operation/native consumption. | Five-second RS256 grant using the existing Nessie application JWKS identity. Exact executor/environment/thread/provider session, command/HMAC, epoch/generation and native association. Native consumption currently refuses as unbound. |
| `t3.catalog.page`, `t3.catalog.complete` | Machine-only POST `/api/executor-daemon/t3/catalog`, domain `t3_catalog`; T05 refreshed saved human and native-verified publish lease. | Immutable publication/page receipt, original ordinal cursor/counts and completion. Replayed pages must match all metadata; a read lease cannot publish. |
| `t3.receipt.reconcile` | Machine-only POST `/api/executor-daemon/t3/receipt`, domain `t3_receipt`; exact server-offered command/attempt/epoch/generation/ordinal. | Retained admitted/provider-observed/unknown/rejected evidence. Never creates a receipt from caller assertions. Conflicting sequence/provider evidence fails. |
| `t3.catalog.unavailable` | Machine-only POST `/api/executor-daemon/t3/source-unavailable`, domain `t3_catalog`, exact current source generation. | Unavailable state; preserves identities, aliases, watermarks and tombstones. Cannot restore readiness. |
| `sweepT3Broker` | Existing API maintenance scheduler and sweep lock, 15-second interval. | At most 20 executors and 100 due relay/delivery rows each per tick. Erases ciphertext; unknown offered outcomes and committed receipts survive. |

WebMCP and internal/external MCP register the canonical finite/stream/resource
facades above, preserving original operation IDs, inputs/results, command IDs,
scopes and receipts. Machine publication, signing and receipt routes stay private.
UI/tool registration is owned by its dedicated workers. No server capability is
claimed user-reachable by this source checkpoint.

## Actor-based finite tools

The root export `createT3CodingSessionToolGateway(deps)` implements
`CodingSessionToolGateway` entirely inside executor-manage. Services are
`{prisma,humanAuthority,publicOrigin,encryptionKeyRing}`; callers import no API
gateway and receive no browser token. The constructor's copied `boundTools` set
contains only finite read methods admitted by T08's concrete supported-policy
registry, not every operation in the source inventory. It is implementation
discovery, not a grant or a claim that any particular computer is online.

Each `execute` snapshots the original tool input through its original codec,
extracts every target before routing, and calls `admitT3ActorOperationTarget`
with the actual actor and selected team. No first-thread anchor stands in for
other targets. The current signed runtime supplies epoch and incarnation. The
request then enters `executeT3Operation`, its existing encrypted spool and result
projector. The actor admission path is distinct from browser credential admission;
protected actor references restore through `refreshT3ActorOperationAdmission`.
MCP origin is captured before human derivation. Dispatch and each result read
repeat the shared authority consumption. Calls have a 30-second ceiling and
erase demand on exit; the shared tool output ceiling remains 128 KiB.
The routing admission also receives the exact original method/command so an
explicit tool grant cannot be inferred from target access alone.

Workers 20/21 own registration and explicit per-call tool grants. T08's internal
actor path also needs their canonical persisted grant consumer for subsequent
lane consumption. Caller-provided grant lists and a callback result cannot
replace it. No stream/resource handle or native mutation is exposed by this
finite gateway. Commands retain the separate durable receipt path and remain
outside this read-only implementation set.

Read dispatch also depends on the same caller's operation-bound catalog lease
from owner 1. It must be issued from the sealed admission for the persisted
relay, carried only to the executor and checked against the matching live local
consent. A tray creator's lease cannot serve another recipient. Initial runtime
composition rejects unsupported multi-grant operations atomically. Actor and
catalog-lease producer imports require parent integration; source-only fixtures
do not establish a successful user/tool journey.

Actor policy locks must precede executor locks. The existing daemon control
boundary now exposes `authorizeExecutorDaemonControlCallInTransaction`; the
original wrapper delegates to that same signature/epoch/liveness implementation.
The broker calls T08's opaque `lockT3OperationAdmissions` through
`lockT3BrokerAuthorities` before its executor lock on enqueue/read and before the
shared signed core on exchange/effect. Signed paths retain their authenticated
preflight before preparing saved actors outside the transaction. Mixed exchanges
prelock the full bounded batch in canonical order. The actor batch-lock producer
must be integrated before this ordering can be qualified. A real PostgreSQL fixture for
signature and epoch rejection through the shared transaction core is authored
and unrun.

## Ordered publication

The additive schema stores immutable publication executor/environment/root,
capture generation, original selection, watermark, snapshot digest, grant
reference/generation and explicitly unattested prospective provenance. Pages
record ordinal, first row, count and digest of the entire ordered metadata page.
Entries retain original thread ID, group path and group/row/global ordinals.
There is no transcript, UUID sort, timestamp sort or hidden catalog truncation.

Each page is bounded to 500 rows and the signed route to 2 MiB. Completion checks
gaps/counts/current mappings, hydration, source watermark and root generation.
The catalog can exceed 5,000 identities; an authored 5,101-row PG fixture reads
back through unrelated 173-row client pages. Exact-thread grants must account
for their whole protected selection. Only a canonical `whole_source` grant can
certify root completion; client `scope` cannot upgrade it. Omissions never
mean deletion. Current tombstones override older membership. Capture changes
invalidate completion but retain previous ordered catalogs with explicit stale
state. Conflicting sources remain explicit and cannot become ready.

`recordT3CatalogPublication` calls actual T05
`prepareRetainedImportGrantActor`, `consumeT3CatalogPublication` and
`admitRetainedT3SessionMapping`. The grant is prospective import/export policy,
not historical authorship or original-copy attestation. Read and publish are
separate native-verified lease purposes. Existing native `sessionGrantWhere`
excludes T3-mapped rows, closing pairing-owner and legacy native-share disclosure.

A new whole-source capture enters through page zero/entry zero, or completion
of an explicitly empty source. The authenticated daemon transaction holds the
executor connection lock, then locks the grant for update and the environment
and root. If the root generation differs, T05's concrete
`consumeT3CatalogCaptureTransition` checks the active whole-source grant, current
human/issuer and native-checked publish lease before `advanceT3Capture` compares
and sets the locked previous generation. That transition clears completeness
and hydration; migration09000 permanently revokes every mismatched pending or
active grant and its leases. Strict `consumeT3CatalogPublication` follows the
CAS before any mapping/page write and runs again before commit. A failed page
rolls back the transition and revocations. Later pages and selection-only
publications cannot advance a root. Replaying page zero in the current generation
uses ordinary strict admission and the existing immutable page digest.

This caller requires parent integration of T05 private
`47400d721cad342f083c2f877f4f16975ab82524`, including its strict generation
consumer and immutable revocation trigger. Thread-selection challenges bind the
current generation; they do not allocate a new root capture. The storage rollback
PG fixture is authored but unrun and does not substitute for real consent tests.

Public `createT3CatalogPublicationTransport` implements signed page/completion
transport. The retained owner must bind `T3CatalogPublicationPort` to an actual
held original-order iterator. A local catalog reference is not server-readable
and no substitute source reader is introduced here.

## Runtime lane and authority

The existing daemon session cadence/wake socket drives one signed lane. There
are at most 64 demands, eight frames per exchange, one outstanding response
credit, 8 MiB per response and 32 MiB buffered responses. Encrypted request and
response bytes expire; relay metadata is not a second transcript. Current
credential references are refreshed through T08 and consumed inside the same
connection lock before delivery and publication. Command fingerprints use
versioned, domain-separated HMAC keys; no plaintext prompt fingerprint is stored.
Receipt creation follows T08's admitted command purpose, including conditional
refresh mutations, rather than the mere presence of a caller command ID. The
sweeper chooses the oldest due executor first and expires runtime observations
as well as spool bytes, preventing busy executors from starving older cleanup.

`createT3GatewayBinding(deps, lease, signal)` calls T08's
`createT3GatewayInitiation` on its actual verified first principal. It needs no
fourth argument. General `T3BrokerContext` instead accepts an optional sealed
`initiation`; the MCP ingress obtains it from `createT3McpInitiation` with its
actual authorized action and verified principal. Commands without it fail
admission. The relay's protected authority JSON stores version, credential and
captured initiation together. Refresh restores that captured origin through T08;
raw request/tool fields cannot supply it. The first-command fingerprint includes
the captured initiation, so a different initiating actor or entrypoint cannot
reuse an admitted command. Correlation retries compare the protected context too.

The request HMAC still covers only the original encoded request. Authenticated
lane offers carry original `Threads.ThreadManagementProvenance` separately as
`ExecutorT3LaneDelivery.provenance`; only those original actor/source fields cross
the lane, never captured credential/human references. The executor decodes them
with original actor/source schemas and rejects a changed delivery on active
replay. Runtime control slots must require this prospective provenance; it is
neither historical authorship nor native effect permission. These imports require
parent integration of T08 `878e49fbb01ee028f2b54e74b0db695f8e5a445d`.

`T3SessionLaneRuntime.describe()` must report the actual held graph incarnation
and physical source/capture binding. The metadata registry expires after 60
seconds and confers no human or native effect permission. `open` receives the
original envelope plus its opaque broker request HMAC. Source continuity and
runtime incarnation are distinct. The runtime owner produces incarnation only
after actual exclusive writer/database-file acquisition; a UUID in a request
cannot assert readiness.

Gateway binding opens a canonical runtime lease before returning. One serial
registry check runs every five seconds, including while the public socket is
idle. An expired/unavailable signed descriptor, replaced runtime incarnation,
lost current source, or a check stalled for five seconds aborts the binding and
closes its credential lease. Checks share one in-flight transaction; closing
clears timers and does not renew the daemon observation. The PostgreSQL idle
replacement/expired-readiness fixture is authored and unrun.

The finite effect client verifies the response signature against the existing
JWKS at the enrolled HTTPS origin, fresh nonce/proof digest, immutable selection
and expiry. Its process-local grant cannot be forged by JSON or constructor
access. T03C compares the issuer origin with protected enrolled state and
reconsumes before native effects. Current `consumeT3NativeEffectAdmission`
explicitly refuses an unbound native association. Alias rows and import grants
never replace that gate. T08 currently projects only original thread-title
results; other result owners remain fail-closed, including HTTP/streams.

## Qualification and integration

Only bounded builtin syntax probes and Git whitespace checks ran. All authored
PG, API, lane and signature tests are unrun. No install, compiler, database,
server/browser, native package or provider session ran. Historical passive
capture qualification does not qualify this code or bind its prerequisites.

After the coordinator integrates the graph and grants the serial window, export
an isolated migrated `DATABASE_URL` and `TZ=UTC`, then run:

- `pnpm exec turbo run test:t3-session-broker --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1`
- In the integrated public repository: `pnpm exec turbo run test:t3-session-broker --root-turbo-json=scripts/turbo.public.json --concurrency=1`

Compilers remain at most 5 GiB, tests 512 MiB, concurrency one, with fresh Maxis
headroom of at least 12 GiB. These commands are a qualification request, not an
authorized lane or a claim that they ran. Pending manual journeys: actual held
catalog publication through native consent; complete original order including
archived/nested/tombstoned rows; finite/read/stream user and WebMCP/MCP entry
points; dropped response, revoked grant, capture/epoch change and reconnect;
actual independently admitted native effect after its producer exists.

Shared registration hunks for parent integration: additive Prisma/migration05000,
executor-manage root exports/signature domains, API daemon registrar/rate-limit
paths/maintenance timer, focused scripts/Turbo tasks, public API client/daemon
cadence/protocol exports. The executor gitlink stays unstaged; `04000`, environment
auth routes, gateway codecs, admin components and personal state are untouched.

## Authenticated finite read doorway

### Signed retained offer composition

The offer transaction now calls the integrated
`consumeT3OperationCatalogLeases(tx, admission)` after the real machine verifier,
opaque batch prelocks and current source admission. It encrypts the returned
descriptors beside the original request in the existing relay spool. A retry
calls `consumeT3OperationCatalogLeaseReplay` on those exact saved descriptors;
an already-offered attempt with no descriptors is refused. No transcript, token
table or alternate transport is added.

The original request, admission and spool must match the relay HMAC. The offer
deadline is capped by the admission, relay and every descriptor; user polling
does not renew it. Source or replay denial retires demand. Only the public
retained implementation ceiling (eight finite RPCs and five HTTP reads) can
enqueue or receive an offer. Actual targets and result projection narrow this
further; commands, conditional refresh and streams stay unavailable.

The real-PG forged-admission fixture covers first issue and saved replay without
changing the stored spool or expiry. It is authored and unrun. Syntax parsing
does not qualify UOA, PostgreSQL, native source consent or held runtime delivery.

### Browser contract

The browser-safe contract `@nessie/schemas/t3-session/finite-read` names
`POST /api/executors/:executorId/t3/finite-reads`. Its body is
`{environmentId, method, input}`. `T3FiniteReadBody` derives its correlated encoded
input types from the original protocol; the server must decode `input` with the
same original method codec. No actor, token, scope, epoch, runtime generation,
command receipt or native key is accepted from the browser.

The bounded contract admits only archived shell, thread family, thread titles,
thread projection and thread search. The actual gateway must intersect its
implemented finite receipt-none inventory and freshly admit the authenticated
actor, selected team, every target and signed runtime. Conditional `vcs.listRefs`,
commands, streams, HTTP forwarding and unsupported graph targets are excluded.
Results use the same projected text envelope as MCP, capped at 128 KiB in UTF-8;
retrying a read requires new admission.

`registerT3FiniteReadRoutes` is mounted by the existing executor registrar. It
uses `requireActorContext` and `requireUserActor`, requires the selected team,
decodes the exact original input and calls `createT3FiniteReadGateway(deps)`.
That trusted UI constructor selects internal `{kind:'ui', actor}` and the actual
`admitT3UiOperationTarget` / `prepareT3UiOperationAdmission` producers. The
protected origin remains `gateway` across relay restoration; a browser payload
cannot choose it. Delegated agents and machine/tool contexts cannot enter this
branch. MCP retains `createT3CodingSessionToolGateway` and its persisted grant
consumer, with no invented agent identity or browser credential.

Both constructors share finite dispatch, current signed routing, encrypted
relay, batch prelocks, operation catalog leases and result projection. The route
returns only the bounded projected reply, propagates disconnect cancellation,
and prevents caching. Root's `createT3FiniteReadTransport` facade and WebMCP use
this doorway; internal/external MCP use the actor constructor. There is no
generic HTTP execution, command retry or stream resource handle in this route.

Three shared contract fixtures, three negative HTTP fixtures and the additional
gateway boundary fixture are authored and unrun. Only bounded syntax/JSON and
whitespace checks ran. No HTTP, compiler, database, browser, UOA/native-consent
or held-runtime success is claimed. The integrated manual journey must exercise
both real UI reads and both MCP callers, source and tool revocation, offline
recovery, cancellation and late replies before this capability is qualified.

## Native execution phase intake

`exchangeT3NativeExecution` is mounted at
`POST /api/executor-daemon/t3/native-execution` (64 KiB). It uses the existing
enrolled daemon verifier with the separate `t3_native_execution` signing domain.
Every input has executor, epoch, observed time and signature. All operations are
finite; none returns a stream, user tool credential or transcript.

| Operation | Additional input | Result / authority |
| --- | --- | --- |
| `execution.issuer.offer` | Execution-purpose descriptor | Pending offer from canonical issuer intake; not enrollment approval |
| `execution.issuer.pending` | None | Only this authenticated executor's pending challenges |
| `execution.issuer.proof` | Protected owner-dialog receipt | Pending-human enrollment; enrolled key is not taken from a receipt |
| `execution.phase` | Environment, correlation, relay HMAC, phase selector | Exact opaque phase payload signed by the production application RS256/JWKS key |
| `execution.receipt` | Same relay selector, protected service receipt | Canonical enrolled-key receipt consumption |

The broker authenticates the daemon before reading the protected relay. It
checks the original encrypted request and HMAC, refreshes the saved human or
agent admission outside the transaction, then takes the canonical batch locks
before executor/source locks. Inside the same real daemon verifier it checks
current epoch, live relay, command, runtime and initiation, consumes the opaque
phase or receipt, and reconsumes original authority before returning. A raw DTO
cannot reach the application signer. Signed phases expire within five seconds.

Reserve selects `{phase:'reserve',graphId}` and contains no native or provider
session ID. Launch selects `{phase:'launch',reservationId,preparationReceipt}`.
The execution service produces `T3ExecutionPreparationPayloadSchema` under
`nessie.t3.execution.preparation.v1` only after original authorized preparation
has produced and held the actual process descriptor, before spawn. Its
`launchDigest` hashes that exact native payload. It is absent from the prelaunch
graph and cannot be inferred from normalized `launchThread` input, guessed cwd
or environment. Workspace/git effects still require original command and target
authority. Associate's provider-session selector is not evidence: the protected
service's observed provider output and enrolled receipt must establish it.

Descriptor, actor and initiation references hash sorted-key
`canonicalExecutorJson`. A phase `admissionDigest` hashes the exact serialized
payload's UTF-8 bytes, without reserialization or a signing domain. Signatures
use the canonical protocol domain, one newline and exact payload bytes. Replay
and nonce transitions belong to the canonical persisted phase/receipt consumers;
an HTTP retry never creates a replacement phase or renews its expiry.

Human enrollment is separately mounted at
`/api/t3/execution/issuer-enrollments`: POST selects an existing offer with a UUID
request ID; GET/DELETE `/:enrollmentId` read/revoke; POST
`/:enrollmentId/verification` and `/approve` use current UOA authority and the
existing assurance resolver. Enrollment IDs are 64 lowercase hex characters.
The canonical owner/admin producer checks the private computer and both local
protected proof and human approval. These are interactive security ceremonies,
not WebMCP/MCP actions. The owning Computer surface still needs the integrated
execution-key review UI; the route alone is not delivery. Machine receipts are
private, and tools must use the original operation gateway rather than this
endpoint.

The authority owner supplies migration10000 and opaque issuer/phase/inspection
producers. The runtime owner supplies the managed executing graph and original
preparation order; custody supplies protected service receipts. Non-executing
inspection is separate from an execution relay: it needs a persisted challenge,
exact original request, saved initiation and HMAC key version, then fresh source
admission and service graph proof before normal command admission. Retained
readiness is never widened into execution permission. These prerequisite imports
and the inspection-to-command composition must be integrated before compilation
or any positive native qualification.

Native boundary, opaque-signer, real-PG machine-signature and negative human HTTP
fixtures are authored under `test:t3-session-broker`; none has run in SOURCE/TINY.
Pending manual journey: actual Computer enrollment with UOA and protected local
dialog; original authorized preparation; reservation, exact process preparation,
launch and observed association; denied cross-purpose key, expired phase,
revoked human/source/tool authority, and lost-response replay. Root owns the
serial build/sign/install and this installed journey.

### Inspection and original command promotion

Cold source inspection has its own signed `role:'source-inspection'` descriptor
and `ExecutorT3InspectionRuntime` availability registry (additive migration
`20261108011003_t3_inspection_runtime`). It pins the actual source, capture,
environment, epoch, revision and writer incarnation. It requires a current
available source, but cannot claim retained catalog completeness. Descriptor
withdrawal, heartbeat expiry, source loss and generation replacement fence
routing. The existing retained-ready table and its publication requirements
remain separate; reads never select a cold-only graph.

`describeInspections()` supplies these descriptors independently of `describe()`.
The actual original launch method selects `createT3InspectionRuntimeLease` and
the inspection registry. After normal original admission, enqueue, signed lane
delivery, reader/result consumption and native-effect routing select the same
registry for that exact launch request. The choice is not a caller-controlled
role field or grant. Normal source/actor/tool/target/graph and native authority
are still required at their existing boundaries.

The original `orchestration.launchThread` path now calls
`prepareT3BrokerExecution` before enqueue. It obtains the canonical opaque
inspection admission, takes the normal batch locks, checks current source and
runtime, and persists the original encoded request, initiation, relay HMAC and
fingerprint key version through `createT3NativeExecutionInspection`. There is
no execution relay and no provider-session allocation at this stage.

Each inspection offer also carries `retentionExpiresAt`, taken from the current
opaque original admission deadline. This is the pending held-resource cap,
distinct from the signed challenge's five-second first-acceptance window. It
is passed into `inspect` delivery so a disconnected child can enforce its own
hard bound. No callback or retention deadline can authorize a native effect.

On a verified graph receipt, the existing exchange ACK carries the exact
`{graphId,expiresAt}` returned by `consumeT3NativeExecutionGraph`, plus the
canonical full-receipt SHA256 and original inspection, request SHA, relay HMAC,
command/correlation, executor/environment/epoch/runtime and source identity.
It never guesses the graph parent deadline from the five-second signature.
Repeated receipt intake returns the immutable accepted graph expiry.

The public pump validates that ACK against its existing held selection, calls
the lifecycle-only `acceptInspection(request,accepted,sameSignal)`, and drops
receipt work without aborting the graph parent. Acceptance can only shorten the
original pending cap. Exact duplicate ACKs do not rearm timers or call lifecycle
hooks again. The later original command reuses the same held graph and requires
its own signed admissions; a command offer arriving before its acceptance ACK
waits for another exchange. Source/writer loss, parent expiry, connection
replacement or close aborts and joins `releaseInspection(inspectionId)` before
the resource slot is released. Acceptance never publishes read/execution ready.

Only the creator of a new inspection may continue to enqueue. Under the executor
lock, any saved inspection (also under another correlation for that command),
relay, delivery or command receipt refuses another first dispatch with
`T3_LAUNCH_RECONCILIATION_REQUIRED`. A second caller never joins or renews the
first caller's reader. Machine challenge polling and byte-exact receipt retries
remain within the original fixed deadlines.

The existing `t3.operations.exchange` carries optional `inspectionRuntimes`
(availability only), `inspectionReceipts`, `inspections` and
`inspectionAcknowledged`. `T3SessionLaneRuntime.inspect` is optional; retained
runtimes omit it. The executing runtime must route it to the same held,
service-registered graph later used by `open`. The inspection pump never calls
`open`, preserves exact receipt bytes on uncertain replies, fixes the challenge
deadline and joins inspector finalizers before releasing capacity or closing.
It introduces no second session transport or durable transcript.

Before the exchange transaction, the broker restores current authority for
every inspection candidate. The shared complete batch prelocks cover normal
and inspection admissions together (at most 64). Inside the real daemon
verifier, `consumeT3NativeExecutionGraph` verifies the enrolled-service receipt;
only that success receives an acknowledgement. An expired inspection cannot
stall unrelated session delivery. Pending challenges are signed only through
`captureT3NativeExecutionInspection` and the distinct inspection domain, without
renewal or a caller-created payload.

After accepted graph evidence appears, the waiting caller restores normal
admission from the original persisted reference and initiation. Every target
must pass the normal graph-aware consumer. Enqueue uses the unchanged original
request and the saved HMAC key version, even across key rotation. The original
command receipt is created only here. `prepareT3ExecutionOffer` reconsumes normal
authority, attaches the immutable graph receipt to the encrypted relay spool,
and preserves that receipt on retries. No catalog read lease is used for a write.

The graph does not contain `launchDigest` or allocate a provider session. The
original held writer's actual provider-session ID reaches the service's later
preparation receipt, with the exact process launch digest, before spawn. Reserve
remains free of both provider-session and native IDs.

The transport source is authored against the authority owner's concrete
inspection/graph APIs; parent integration is required before compilation.
The five-second inspection/receipt freshness window bounds first acceptance.
The accepted graph has a separate fixed parent expiry, bounded by the original
operation, reference, source and issuer; normal offers reconsume that parent.
Neither receipt retries nor ordinary credit polling renew either lifetime.
Retained-inspector refusal, unannounced runtime, receipt-domain and opaque
inspection signer fixtures are authored and unrun. No executing graph, native
preparation or installed end-to-end success is claimed.

## Bounded large finite replies

Original unpaged shell, archive and family replies use the same finite API even
when their encoded result exceeds the 8 MiB frame ceiling. Only retained finite
reads can use `T3LaneFrame.fragment`. Commands and subscriptions gain no new
transport permission. The original input/result codecs and catalog order are
unchanged; there is no source pagination, second transcript or larger frame.

The executor serializes the exact original encoded result once, hashes its UTF-8
bytes and emits at most 1 MiB raw bytes per base64 fragment. Each fragment carries
the same SHA256/total/count and consecutive index. The transport ordinal equals
that index. Only the final part is final. The existing one-frame credit prevents
overwriting unconsumed bytes; lost acknowledgements retry identical signed data.
Retained serialized buffers have a 128 MiB per-result and process byte ceiling.
Capacity denial is explicit (`capacity_exceeded`), never a successful truncation.

`fragment-store.ts` validates exact geometry/base64 and records only one encrypted
pending fragment plus a small `finiteTransfer` descriptor inside the existing
encrypted request spool. Current original actor/source/grants, runtime, epoch,
capture and selection fences apply to every fragment and replay. Changed digest,
count, size, order, result kind or final marker is denied. No migration is needed.

`finite-assembly.ts` allocates one bounded process-local byte buffer and releases
it on cancellation, failure or expiry. `projectT3ReassembledReply` compares its
digest and complete byte count to persisted signed-lane progress, uses fatal
UTF-8 decoding and the original codec, reconsumes current admission and applies
the canonical result projector before release. Neither partial bytes nor
unprojected objects reach a caller. The typed catalog reader retains its existing
`exchangeT3Resource` / `executeT3Operation` return contract.

Byte budgets do not pretend to bound the memory of the final original typed
object. The unpaged contract still materializes that object. Lease and source
deadlines stay fixed; slow transfers fail instead of renewing access. Restarts
that lose the held finite buffer retire that attempt; they do not requery the
source under an existing result digest.

New transport, Unicode, replay/order/digest/final, cancellation cleanup and real
PostgreSQL storage fixtures are authored under `test:t3-session-broker`, unrun in
SOURCE/TINY. Qualification must include an actual >8 MiB shell/archive/family
catalog, exact ordering and typed original output, source/selection revocation
mid-transfer, disconnect/reconnect and memory limits. No manual success is claimed.

## Launch receipt reconciliation

The machine-only MCP launch gateway calls root-exported
`reconcileT3LaunchToolOperation(services, {actor,readerId,correlationId,request}, signal)`
before choosing a runtime on every invocation. Services are the existing actor
gateway services, including `humanAuthority`, `publicOrigin`, Prisma and the
encryption ring. The request is the original decoded tool input; it carries no
caller-selected runtime, actor reference or protected initiation.

`T3LaunchAttemptDisposition` is either `unrecorded` or `recorded` with a
`T3LaunchReconciliation`. An unrecorded snapshot reaches the ordinary execute
path and its atomic first-dispatch guard; it is not a reservation or authority.
Recorded attempts never enqueue again. Two concurrent absent snapshots cannot
both create a command. A surviving receipt or delivery still fences execution
after the relay is swept. No extra store, cleanup mutation or replacement
correlation is used for recovery.

Historical routing comes only from the encrypted original relay/inspection
request. The broker decodes it with the original codec, compares the exact tool
body and command and verifies the persisted request HMAC/key version. Missing
bytes or missing reader identity return `recorded/unknown`, with no receipt
metadata; current runtime announcements never reconstruct an old request.

The lower-level `reconcileT3LaunchOperation(broker, {actor,readerId,request}, signal)`
accepts that original full request. It prepares fresh opaque inspection authority,
prelocks before executor/source locks, and consumes the dedicated
`consumeT3LaunchReceiptAuthority` against the saved reference. This metadata-only
consumer permits saved actor expiry, but still checks current UOA, tool policy,
private owner, whole-source grant, actor/agent, source, operation and initiation.
It does not renew the reference, inspection or graph, and inspection authority
cannot project a result or execute effects.

`T3LaunchReconciliation` returns `outcome:'terminal'` with a projected original
launch reply, `outcome:'unknown'` with optional receipt evidence, or
`outcome:'not_dispatched'` for an expired inspection with no graph, delivery,
relay or command receipt. The last outcome permits a new command ID while the
old inspection stays as the original command's fence. Terminal readback requires a final mailbox,
exact saved reader/command/correlation/HMAC/delivery and a separately restored
normal operation admission, live runtime and canonical result projection.
MCP launch acknowledgement or disconnect after a final frame erases the relay
request and delivery payload. The acknowledged relay stays in `responding` with
no active reader or daemon demand. Only reconciliation can read its encrypted
reply. The reply counts towards the buffer cap until the original mailbox
deadline. Completed, cancelled and expired relays carry no payloads.
Admission and `provider_observed` receipt metadata cannot reconstruct a reply.
Unknown outcomes require reconciliation with the same command ID. A separate
`getThreadProjection` suggestion is present only when the original input names
a thread, needs its own read admission, and does not prove command completion.

Reconciliation performs no enqueue, acknowledgement, cancellation, renewal or
reader reopening. Auth3's `authorization/launch-receipt-authority.ts` producer
and Worker21's gateway invocation require parent integration with this source.
Receipt/fingerprint and PostgreSQL expiry/racing-first-dispatch fixtures are
authored in `test:t3-session-broker`, unrun. Successful terminal projection,
revocation, real MCP retry and installed native behavior remain unqualified.

## Protected provider frame intake

The existing authenticated `POST /api/executor-daemon/t3/native-execution`
accepts `operation:'execution.frame'` alongside phase intake. Its signed daemon
envelope selects only the original executor/environment/correlation/relay HMAC
and `input:{reservationId,frameReceipt}`. The receipt must be the dedicated
service-signed `FRAME_PREPARATION` observation of held serializer bytes. The graph
does not load machine keys. No caller-authored method, hash, provider identity,
home, binding, nonce or lifetime is accepted as frame authority.

The production path authenticates through the existing daemon verifier before
restoring the protected relay's original request/reference/initiation. It then
prelocks the complete opaque operation batch, repeats the same verifier in the
executor transaction, checks the immutable relay and consumes current original
command authority. `consumeT3NativeExecutionFrameAdmission` verifies the enrolled
service receipt, original launch, provider purpose, exact accepted launch payload
and custody, and owns immutable frame replay state. It is separate from the
post-association effect-grant producer.

`signT3NativeExecutionFrameAdmission` accepts only that opaque consumer result.
It captures the exact payload string, validates the shared strict schema and
five-second window, then signs UTF-8 `nessie.t3.execution.frame.v1 + '\n' + payload`
using the existing production RS256/JWKS key. It neither reserializes the payload
nor creates or renews a nonce. The native service must independently verify the
signature against its protected enrolled origin, compare exact held bytes and
process, and claim the nonce before the write. Association remains separate.

This source requires Auth3's concrete `native-execution-frames.ts` producer and
the public frame schemas from `0ba8d4f` through parent integration. Envelope,
unsealed-signer and wrong-domain/missing-relay PostgreSQL fixtures are authored,
unrun. Actual protected serializer observation, native write/replay verification
and the parent relay consumer remain the runtime/custody owners' integration;
no native or end-to-end success is claimed here.

### Native execution daemon client

The public daemon now owns `createT3NativeExecutionTransport` in
`src/t3-native-execution-transport.ts`. Its operation-scoped phase/frame/receipt
port uses the existing signed native-execution endpoint; the protected graph
gets only finite requests and responses, never ambient machine credentials.
The shared `T3NativeExecutionIntakeSchema` is the backend wire codec as well.
No original actor, initiation, request, home, key or frame method/hash can be
supplied through that wire selector. The backend still restores the encrypted
original relay, compares its HMAC, prelocks the opaque admission and consumes
the original authority before issuing exact RSA-signed payload bytes.

Client parsing and graph/request correlation are transport checks, not native
authority. The protected service remains the signature and one-use nonce
consumer. Requests are bounded, do not follow redirects, and are never retried
by the facade. Runtime composition must attach this port to the same original
held open operation and its parent cancellation; its serializer integration and
installed service journey remain prerequisites, not checkpoint claims.
