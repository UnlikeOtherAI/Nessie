# Native execution authority

Execution issuer enrollment is a product delegation to a protected service key.
It does not copy UOA identities or memberships and does not confer source, target,
provider, or execution readiness. A paired daemon's offered public key is pending
metadata. Activation requires a signed protected local-owner-dialog proof and a
separate current UOA human action by the selected-team private executor owner.
The key is Ed25519, separate from retained-import signing. Receipt verification
uses only the stored enrollment key and exact UTF8 domain-newline-payload bytes.

The backend implementation is `authorization/native-execution-issuer.ts` in
executor-manage. Its functions and input schemas are root-exported for T07's
production routes. The home is the executor execution-key enrollment review;
the native protected dialog and selected-team enrollment review are its doorways.
UI rendering and tool registration belong to their assigned surface owners.
No new independent tool authorization path is introduced here.

The human browser doorway is Computer → Sessions → T3 execution permission.
Its shared browser contracts, current-owner discovery/list prerequisites,
private automation fences and unrun UI/manual qualification are documented in
[execution-key enrollment](../../testing/t3-execution-issuer-ui.md).

| Operation | Production path / consumer | Result and retry |
| --- | --- | --- |
| Offer service descriptor | Signed daemon `POST /api/executor-daemon/t3/native-execution`, `execution.issuer.offer` | Pending offer; same descriptor and connection epoch keep the original five-minute expiry |
| List offers | Human `listT3ExecutionIssuerOffers(db,actor,executorId,publicOrigin)` | Current owner/team, epoch/revision/origin; finite pending descriptors, never approval |
| Return to enrollment review | Human `listT3ExecutionIssuerEnrollments(db,actor,executorId)` | Latest 64 own reviews, including revoked/expired; current selected-team owner |
| Create enrollment | `POST /api/t3/execution/issuer-enrollments` | `{offerId,requestId}`; exact owner/request retry returns original challenge |
| Poll protected challenge | Signed daemon `execution.issuer.pending` | At most 64 unexpired pending challenges; never approval |
| Submit local proof | Signed daemon `execution.issuer.proof` | Exact stored challenge, descriptor, signature and current executor epoch/revision; identical proof only |
| Review | `GET /api/t3/execution/issuer-enrollments/:id` | Current owner and selected team; status, key and custody fingerprints |
| Start UOA action | `POST /api/t3/execution/issuer-enrollments/:id/verification` | Canonical UOA verification bound to immutable challenge digest |
| Approve | `POST /api/t3/execution/issuer-enrollments/:id/approve` | `{keyId,ssoVerification}`; existing UOA verifier, local proof and current authority rechecked; older active issuer retired |
| Revoke | `DELETE /api/t3/execution/issuer-enrollments/:id` | Monotonic revocation; later phases must reconsume enrollment |

All operations are finite. Human endpoints take the actual server actor, never a
body-supplied actor or origin. Machine endpoints use the existing daemon signed
transport and executor lock. Proof rows precede executor locks. Issuer locks
follow the executor. UOA outages retain their unavailable classification.
The enrollment's upper bound is 24 hours, additionally fenced by current executor
revision and connection epoch. Renewal is a new challenge and approvals; retries
never extend a lifetime. Old keys and accepted evidence cannot be replaced.

Migration `20261108010000_t3_execution_authority` adds product issuer offers,
enrollments, non-executing inspections, signed graph observations and finite
reservations. SQL guards immutable bindings and monotonic evidence/revocation.
Inspection stores original input with the existing encrypted command codec,
protected authority reference, relay HMAC and its key version. No fake relay,
provider session ID or native ID is created by inspection or reservation.
Additive migration `20261108010001_t3_execution_offer_revision` captures the
authorization revision of new offers. Older offers without this evidence cannot
be enrolled. Once a pending offer expires, a new authenticated observation creates
a new candidate; no expired row is extended or removed to recover discovery.

`operation-admission.ts` exposes separate credential/actor inspection preparation
and common `refreshT3OperationInspection(services,{reference,request,initiation},signal)`.
The opaque operation carries `mode: inspection`; normal consumption, projection
and effects reject that mode. Refresh uses actual current UOA/tool/credential
authority and preserves the captured initiating actor and origin. Prospective
inspection requires current whole-source command/private-owner admission for
the exact original `orchestration.launchThread`; it cannot authorize target effects.

`native-execution-inspection.ts` persists the original encrypted request and
protected `{version:1,credential,initiation}` with its HMAC/key version. Its finite
create/refresh producers return `T3NativeExecutionInspection`; only
`captureT3NativeExecutionInspection` yields the exact payload for the existing
backend RSA signer. Bounded read/pending results are protected restore candidates,
not authority. Before a correlation-selected reference is restored for ingress,
`consumeT3NativeExecutionInspectionInitiator` compares the actually consumed
initiator with the saved actor, agent, source scopes, method and initiation.
A refreshed actor deadline can find the original record but cannot replace or
renew it; credential rotation is not reconciled here.

Expired execution graphs have a separate finite, metadata-only reconciliation
consumer: `launch-receipt-authority.ts` exports
`consumeT3LaunchReceiptAuthority(tx,currentOpaqueInspection,savedAuthorityReference)`.
The broker first prepares a fresh inspection from actual ingress, prelocks it,
and passes only the protected persisted relay reference. The consumer rechecks
current UOA, the named command/tool grant, private owner and whole-source grant,
then compares the original actor/agent, source fences, method and initiation.
Only the saved actor-reference deadline is excluded; credential rotation, source
replacement and origin changes still fail. The existing execution retry consumer
continues to require its live parent and graph.

The broker must independently verify the same reader, command and correlation,
original request SHA/HMAC and command fingerprint using the saved initiation and
stored fingerprint key version. Success permits receipt metadata only, never
terminal result bytes, projection, signing, enqueue, acknowledgement, cancellation
or renewal. Results require independent current normal projection authority;
without that authority, the outcome remains unknown. This path does not restore
an expired saved reference or convert inspection mode into operation mode. Current
source unavailability/revocation still denies the metadata read.

`native-execution-graph.ts` verifies the independently enrolled GRAPH signature,
original nonce, every target, root/generation, request SHA, HMAC, initiation and
full custody equality with enrollment. This observation is the concrete target
resolver used by normal launch admission. Unknown or mismatched targets still
fail. `sourceEvidenceDigest` hashes exact GRAPH payload UTF8 bytes, without a
domain or JSON reserialization. The graph has no launch digest and no native ID.

`native-execution-admission.ts` consumes the sealed normal operation and real
active relay before returning an opaque reserve/launch/associate phase. Reserve
has no provider/native session ID. Launch requires the independent service's
PREPARATION receipt for the held native process digest and the original provider
session ID allocated by Orchestrator before adapter-open. Associate must use that
same stored provider ID. `native-execution-receipts.ts` verifies exact phase bytes,
nonce, custody, source and operation again before storing independent native
stdout evidence. Its observed request ID is a provider-frame ID, not an inferred
backend correlation ID. `consumeVerifiedT3NativeAssociation` consumes the accepted
receipt and current parent authority; an alias or selector never grants execution.

Preparation and launch require the signed `processPurpose`. The backend copies
it only after verifying the enrolled preparation and original-operation policy.
The present launch ceiling permits `provider`; original `thread.fork` is a
different dispatch command, and `launchThread.reuseExistingThread` cannot grant
history fork or independent history reads. Association is provider-only. The
shared history-result receipt remains unavailable until the original history
operation and all its source/destination targets have actual admission.

`native-execution-frames.ts` exports strict
`T3NativeExecutionFrameInputSchema` (`{reservationId,frameReceipt}`),
`consumeT3NativeExecutionFrameAdmission(tx,opaqueOperation,input)` and
`captureT3NativeExecutionFrameAdmission(opaque)` (exact serialized payload).
The existing signed daemon transaction performs complete authority prelocks,
original operation/relay consumption and enrolled-key verification of
`nessie.t3.execution.frame-preparation.v1`. Its receipt must bind the exact
accepted provider launch bytes, original source/actor/initiation binding, full
custody, allocated provider session and actual child generation. The service
must obtain bytes from the protected original-operation serializer and retain
them in memory; a method/hash DTO is never sufficient evidence. Subsequent
bootstrap frames cannot substitute a different child under the same reservation.

The backend issues a separate `nessie.t3.execution.frame.v1` payload for exactly
that frame, with a fresh nonce and a deadline no later than five seconds or any
receipt/parent deadline. Migration `20261108011001_t3_execution_frames` stores
immutable frame identity, receipt, exact payload and expiry under the reservation
FK. Identical retry returns the original nonce/bytes and never renews; conflicting
receipt or reservation fails. Direct frame deletion is refused while the parent
exists. Only the protected service consumes the nonce before writing its held
bytes. The finite grant does not establish delivery, authorize arbitrary stdin,
or repeat a write of unknown outcome. Accepted native association closes this
bootstrap authority; later operations require their actual finite effect grant.
The broker owns route/signing composition, and tool transports reuse this same
canonical operation rather than exposing a separate write bypass.

This backend checkpoint depends on public purpose/frame schemas `98445b2` /
`0ba8d4f` through parent integration and on the actual protected serializer and
service producers. It does not advertise execution readiness. Frame signature,
expiry/replay, child replacement, post-association denial and service one-use
write journeys remain part of root qualification; source-only fixtures do not
prove native acceptance.

All challenge/phase acceptance windows are at most five seconds. Accepted graph
and reservation records retain the original operation/reference/source/issuer
upper bound. Preparation is evidence only, so its fresh receipt may follow the
earlier accepted reserve window; workspace mutations and secret resolution still
need their own concrete finite prelaunch effect admission. Normal command
admission, inspection, graph and reservation alone do not authorize those effects.
Every phase issues a fresh finite admission, not an extended
old token. Exact accepted receipts can be acknowledged under current parent
authority; substitutions and renewed deadlines fail. There is no implicit renewal
after the original parent lifetime expires.

The original launch result retains its codec and full projection. The projector
checks the graph-allocated thread and original project, permits only that newly
created thread outside retained catalog membership, and reconsumes every other
referenced thread/environment. The original `resumed` receipt meaning is preserved.

Execution composition and qualification remain incomplete. T03C's native service
refuses the older same-user managed creator: actual SYSTEM process/thread/token
isolation is required before issuer or graph proof can succeed. Runtime owns
the original graph and held settings/credential producer. Broker owns actual
polling, signing, first-command transition and dispatch; UI/tool owners expose
the same canonical operation. No backend bypass or readiness claim is added.

Qualification: source-only checkpoint. The crypto fixtures are authored, not run.
Parent must run the focused authority Turbo gate with an isolated migrated
`DATABASE_URL`, Prisma validation/generation, executor-manage/API typechecks and
the real owner-dialog → UOA approval → graph → reserve → prepare → launch →
association journey, including expiry, wrong key, epoch change and revocation.
No native signing, installation, browser, database or runtime success is claimed.

## First prelaunch effect contract: selected provider secret read

The shared schema and backend verification implement this boundary; a live
protected read producer remains unavailable. The first effect is one fixed protected `op read` child for one
selected provider reference and destination slot. Other preparation effects
(workspace/git/attachments/setup/rollback/shadow-home materialization) remain
unavailable until their own held-operation evidence exists.

Runtime's pinned-source audit identifies `ProviderInstanceRegistry.readInstanceSecrets`
before `SecretResolver.read`, `driver.create` and provider-session allocation.
The original codecs select ordered non-string environment entries and then
`secretReferencesInSettings` config slots. Runtime's pinned `25bf84ab` codec audit
finds no `SettingsSecretValue` fields in either `CodexSettings` or `ClaudeSettings`:
their config-slot plan is empty and the initial native producer must refuse any
candidate config slot for these drivers. Only environment references are eligible.
The original resolver is not a pure
read: its only registered driver is OnePassword, with process spawning, lifetime
caching, batch template writes, `op inject`, individual fallback and a 45-second
timeout. A generic permission for that resolver is therefore excluded.

The codec agreement preserves the original wire representation and digest inputs:

- `ProviderInstanceConfig` contains `driver`, optional trimmed `displayName` and
  `accentColor`, optional `environment` and `enabled`, and optional raw `config`.
  The enclosing `ServerSettings` codec does not insert driver config defaults.
  `providerConfigDigest` hashes the sorted `canonicalExecutorJson` of the original
  `Schema.encodeSync(ProviderInstanceConfig)(decodedEntry)`, with a `sha256:` prefix.
- Environment wire entries have `name`, `value` (default empty string), `sensitive`
  (default false), optional `valueRedacted`, and optional `{provider, reference}`
  `secret`. Decode replaces `value` with that reference and forces `sensitive=true`;
  encoding a reference emits `value:''`, `secret` and `sensitive=true`. Slot indices
  retain their position in the full environment array. Duplicate references are
  separate slots; neither grouping nor deduplication changes the plan.
- `secretProvidersDigest` uses the same original encode, sorted canonical JSON
  and prefixed SHA-256 convention for the `SecretProviderConfig` record map.
  Entries contain `kind`, trimmed nonempty `label` and optional raw `config`;
  the enclosing settings default is an empty map.
- The only admitted secret-provider kind is `one_password`. Its original config
  contains only `account`, matching `^[A-Za-z0-9][A-Za-z0-9._-]*$` with at most
  253 characters. References must satisfy the exact original `op://` grammar
  (maximum 1024 characters) in
  `packages/secret-provider-onepassword/src/shared/definition.ts`.
  There is no original profile/environment config to promote into authority.
  Native process profile/environment restrictions come from protected tool
  installation and creator policy, not additional candidate fields.

These are runtime's source-audited encoding requirements, not an attestation of a
native implementation. Native must reconstruct them from held settings bytes;
a candidate digest cannot replace codec validation. Runtime keeps the sink
installer private. Dedicated per-slot delivery must resolve the exact immutable
sink from the held plan and recipient generation, never an exported callback,
caller-selected destination or raw secret-string return. The framing/receiver
ABI still requires a concrete native/runtime contract before backend issuance.

The native producer contract is `HoldPlan` → `PrepareRead` → `ConsumeRead`:

- Reconstruct the full ordered plan independently from service-held settings,
  compare runtime's exact codec/canonical encodings, and retain the plan. A
  candidate's method or digest does not establish this evidence.
- Select account, reference and destination only from that held plan. Pin a
  fixed descriptor from an immutable trusted tool installation/release record,
  including actual image/namespace/version and fixed profile/environment.
  `pin_execution_image`, PATH resolution or a caller-provided hash cannot supply
  tool trust. No sign-in/account-prompt authority is implied.
- Verify a fresh backend admission and durably claim the read before resuming
  its new SYSTEM-created, protected child in a nested Job. The service owns the
  sole stdout handle. Require zero exit, EOF and positive empty-Job clearance,
  then recheck source/recipient and deliver once through a dedicated private
  channel to the same graph generation and immutable internal slot sink.

Receipt/admission evidence must preserve the original command, request SHA,
relay HMAC, initiation, complete source/graph binding and enrolled service
custody. It also binds the held resource/generation/settings identity and bytes,
provider and secret-provider configuration digests, plan identity, exact slot,
reference/account, trusted installation, actual process descriptor and recipient.
No reservation, provider-session ID or native ID is fabricated for this phase.
Secret values and their content digests never become backend receipts, daemon
DTOs or logs. Duplicate slots each require a separate one-use read.

The permanent logical identity is the accepted graph plus the original full-array
environment index. New plan, read or sink IDs cannot restart an accepted slot
after expiry or uncertain delivery. Exact original receipt/admission bytes may
reconcile under current authority; reconciliation never renews or repeats the
read. Additive migration `20261108011005_t3_execution_secret_reads` adds immutable
graph-linked persistence with a unique `(graph_id, environment_index)`, exact
receipt and admission payload, original observation time and expiry. Its SQL
check bounds expiry to five seconds after observation; direct deletion while the
graph exists and all field substitutions fail. Migrations `11000` through `11004`
remain immutable. Runtime's first selected-instance hydration bypasses original
prefetch, reconcile, cache and invalidate reads: those orchestration artifacts
are not separate original actions. An empty original plan needs no read permits.

The initial contract has one absolute deadline: no later than five seconds from
native preparation observation, the observation deadline or any current operation, source,
graph, relay or issuer deadline. Acceptance, child execution, clearance and value
delivery must all finish before it. Native expiration terminates/cleans up the
child and releases no value. Timeout or uncertain delivery consumes the read
permanently; replay cannot extend expiry, retry the child or switch slots. This
does not inherit the original resolver's 45-second timeout. Longer execution
would require a separately agreed execution/release protocol.

The agreed protocol names are `T3ExecutionSecretReadPreparationPayloadSchema`
(`T3ExecutionSecretReadPreparation`) and `T3ExecutionSecretReadAdmissionSchema`
(`T3ExecutionSecretReadAdmission`), under distinct
`nessie.t3.execution.secret-read-preparation.v1` and
`nessie.t3.execution.secret-read.v1` domains. These are actual shared exports
from public source `3db03fc658469803027b4bdec17dc1510051cc58`, admitted through
parent `bff19521dba7153c06acf561eef14ed04a2ec160`; they do not claim readiness.
Preparation binds action `selected-provider-secret-read`, the full original
binding/custody, accepted graph nonce, native plan/read identities and digest,
held resource/settings/config evidence, environment slot and graph-local sink
identity, recipient generation, trusted tool installation/image/version/process,
and exact account/reference. `maxValueBytes` is fixed at 65536. Preparation's
nonce is its read ID; backend admission gets a separate nonce and the SHA-256
of the exact preparation receipt payload. Evidence is preserved exactly, and
backend issuance cannot restart the observation's five-second window.

`packages/executor-manage/src/t3-session/authorization/native-execution-secret-reads.ts`
exports `T3NativeExecutionSecretReadInputSchema` (only `{preparationReceipt}`),
`consumeT3NativeExecutionSecretReadAdmission(tx, opaqueOperation, input)` and
`captureT3NativeExecutionSecretReadAdmission(opaque)`. Capture returns the exact
persisted payload string and rejects forged or expired process-local seals.
The input schema/type are imported and reexported from the public shared
native-execution intake module, so the consumer and daemon wire use one shape.
The consumer uses `consumeT3NativeExecutionContext`, verifies the enrolled-key
preparation signature and full binding/custody/graph nonce, and bounds expiry by
the observation and current source/operation/graph/relay/issuer deadlines. A
concurrent identical issuance returns the stored nonce/bytes; a different read
for that logical slot is rejected. It never requires or fabricates reservation,
provider-session or native IDs. Internal evidence validation alone is not authority.

The broker's existing signed native-execution endpoint now accepts the finite
`execution.secretRead` operation with only `{preparationReceipt}`. It uses the
same authenticated machine preflight, full opaque batch prelocks before
executor/source locks, in-transaction verifier, exact saved relay restore and
final reconsumption. `signT3NativeExecutionSecretReadAdmission` accepts only the
actual consumer's opaque result and signs the exact persisted payload with the
production RSA key (at least 2048 bits) under `T3_EXECUTION_SECRET_READ_DOMAIN`.
It does not recreate payloads, extend deadlines or mint replacement nonces.
This remains a machine-only boundary within the original launch flow.

The public `T3NativeExecutionTransport.secretRead(input, signal)` method is bound
to the original offered operation and graph. It uses the existing 64 KiB,
no-redirect daemon API and caps its HTTP deadline by the remaining native
observation window. It checks the full observed metadata and receipt byte digest
on the reply, rejects a shifted recipient/tool/slot or extended expiry, and
returns only the exact signed envelope. Parsing is not signature authority;
the service independently verifies its enrolled backend before use. Refusal,
timeout, abort, uncertain delivery or a changed identity yields no success and
causes no automatic retry. Protected-child registration and the private sink
remain runtime-owned composition, with no machine state or keys in the graph.

Native source reconstructs the original held plan and selects only a protected
manifest tool record. The actual read receipt producer, fixed child creator and
private value delivery are not wired. In particular, the inspected `op` 2.41.1
inventory has no proven enforceable noninteractive mode. Fixed environment,
absent stdin/TTY and a five-second kill do not prove that sign-in, biometric or
account prompts are suppressed. Reads remain unavailable until that behavior is
proven for the installed version; no token, prompt or timeout workaround grants
authority. Runtime owns the private original-index sink, native owns observation,
creator and delivery, and root owns installation and combined qualification.

The focused `test:t3-environment-authority` task includes the new cryptographic,
deadline, unsealed-authority and real-PostgreSQL storage fixtures. This source
checkpoint performs only non-evaluating syntax/JSON and whitespace checks;
compiler, Prisma generation, migration application, tests and native/user-facing
qualification remain with root. No successful secret read is claimed.

## Finite original SQL preclaim admission

The existing native-execution route also accepts `execution.preclaim` with only
the shared `{preparationReceipt}` schema. This machine-only operation restores
the original saved relay, takes the same full admission batch prelocks, consumes
current canonical authority and verifies the enrolled native preparation. It
authorizes only the exact original conditional pending-to-running lease/attempt
UPDATE for a captured `provider-turn.start`, not execution of that effect.

`consumeT3NativeExecutionPreclaimAdmission` verifies the accepted Graph nonce,
source evidence, custody and original parent/initial/run/release relationship.
The parent type must match the original launch's `reuseExistingThread`, and the
initial message must exist and match its supplied ID. Its opaque result captures
the exact persisted payload string; `signT3NativeExecutionPreclaimAdmission`
signs only those bytes under `nessie.t3.execution.sql-preclaim.v1`, using RSA
with at least 2048 bits. Reconsumption before signing retains current authority.

Additive migration `20261108011006_t3_execution_preclaims` preserves one immutable
Graph/effect/pre-update-attempt identity, exact receipt/payload and original
observation/expiry. Attempt counts use BIGINT to preserve the public safe-integer
range. Concurrent identical issuance uses insert-on-conflict followed by exact
winner comparison; it adds no Graph lock upgrade. Replacement evidence and
nonces cannot renew an expired or uncertain attempt. Removal of the parent
evidence Graph may cascade; direct deletion while it exists is denied.

The total cap starts at native observation and is at most five seconds, shortened
by current operation/source/Graph/relay/issuer bounds. Native independently
verifies the backend signature and rereads original SQLite evidence before
durable consumption. Runtime supplies both wall and monotonic deadlines to the
actual original conditional SQL. Full details are in the public
[preclaim contract](../../../executor/docs/t3-execution-preclaims.md).

Startup/import/recovery writes, pending-claim reconciliation, real activation,
provider effects and signed installed positive preclaim execution remain
unfinished. No server identity data is added. Cryptographic context fixtures
and real PostgreSQL storage constraints do not establish an enrolled successful
production admission or permission to launch a provider.

## Original lifecycle mutation consumer

The protected runtime requires `SessionLifecycleAuthority` before building its
original executing host graph. It guards five actual startup/shutdown calls:
legacy shell reconciliation, runtime recovery, delegated-task recovery,
shutdown preparation and shutdown reconciliation. Its one-use finite action
wrapper preserves the actual original result, rejects escaped or repeated
mutation Effects and joins interrupted work. Provider shutdown still runs when
shutdown SQL authority is refused; that failure never becomes a successful
lifecycle stop or native clearance receipt.

The source audit found source-wide writes in these original paths. In particular,
`reconcileAfterProcessLoss` cancels pending/running process-bound effects and
requeues running replay-safe effects, including imported rows. A selected launch,
source inspection, reserve or SQL preclaim cannot authorize that entire set.
The real producer must independently establish the affected rows and their
original operation/resource ownership, then consume current authority for each
affected target before mutation. It must also fence the observed plan against
changes before the actual SQL/event commit. No positive lifecycle schema, domain,
receipt or signer is introduced by this consumer boundary.

The public [lifecycle contract](../../../executor/docs/t3-lifecycle-authority.md)
records the exact original methods and current qualification. This machine-only
guard does not enable startup/recovery, continuation intake, provider activation
or imported pending effects. Those producers and complete signed installed
journeys remain required by the original goal.

### Complete legacy-shell action

The first startup action now has an independent native preparation receipt and
finite backend admission under `nessie.t3.execution.legacy-shell.v1`.
`consumeT3NativeLegacyShellAdmission` consumes the same sealed original launch,
full upstream prelocks and current private owner's whole-source grant, then
resolves every actual target. Indexed tombstones belong to that captured-copy
maintenance scope; ordinary transcript-read predicates still exclude them.
Unknown/unimported targets, changed project/root/capture, another owner and
thread-scoped source grants refuse the complete action.

Additive migration `20261108011007_t3_legacy_shell_reconciliation` stores one
immutable receipt and exact admission payload per graph. Issuance cannot renew
the native first-observation window, capped at five seconds and further bounded
by the original candidate, source, operation, graph, relay and issuer. The opaque
signer signs only those stored bytes. Native consumption burns the held attempt,
verifies RS256 independently and rechecks the complete plan before its durable
slot/nonce claims. The original writer also enforces wall and monotonic caps.

The exact contract and pending qualification are in the public
[lifecycle guide](../../../executor/docs/t3-lifecycle-authority.md#finite-signed-shell-action-admission).
This path supplies only shell reconciliation. The remaining lifecycle actions,
actual provider activation and signed installed journeys are still required.
