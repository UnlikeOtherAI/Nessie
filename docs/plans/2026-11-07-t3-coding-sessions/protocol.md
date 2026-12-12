# Session protocol and ownership contract

This specifies the implementation selected in [overview](overview.md). Types
with an `OrchestrationV2` prefix are existing T3 types at
`25bf84ab07f53f141c20239c63e383823a9d5ea0`; types with an `ExecutorT3` prefix
below are proposed public executor transport types. Do not implement these
proposed envelopes as a replacement client protocol.

## Identity and storage

| Identity | Rule |
| --- | --- |
| Environment | Preserve exact persisted T3 `EnvironmentId`. A new executor-owned environment allocates it once. A route/credential renewal never allocates another. Physical source identity/capture generation is separate. |
| App session | Exact `(environmentId, threadId)`, bound to its reporting executor. Preserve every character, including `mcp:` and provider-derived forms. A UUID may identify its Nessie index row, never replace its T3 wire ID. |
| Project | Preserve T3 `ProjectId` scoped by environment. A local coding project/workspace is not automatically a Nessie collaboration Project. Explicit product association is separate data. |
| Provider thread | Preserve its own ID, provider instance/driver, native reference, continuation home, fork cursor and ownership node/run range. Multiple provider threads can belong to one app session. |
| Provider session | Runtime/process connection, not the app session. Preserve provider-session bindings to multiple app threads. Restart may change runtime identity while retaining app/native identity. |
| Run and work | Preserve run, attempt, execution node, provider turn, message, item, plan, checkpoint/scope, transfer and delegated-task identities. Never substitute one for another. |
| Native owner | Computer + provider driver + canonical continuation/history home + native thread/session ID. Provider instance/account-overlay identity is retained separately. |
| Existing authority | Keep human owner, managed agent/run authority, ticket source and session shares distinct. `ExecutorCodingSessionSource` is an authority record, not the import mapping. |

The private mapping needs uniqueness on `(executorId, environmentId, threadId)`
and `(executorId, sessionId)`. An environment binding has one admitted owner
computer. Multiple routes to it converge. Divergent roots with the same
environment ID conflict even on one computer; never choose the newest root or
merge histories. An admitted-source manifest distinguishes separate homes from
symlink aliases, without arbitrary filesystem crawling. The additive
[admitted-source interface](source-mapping.md) defines root conflicts and
capture-bound completeness for T04/T07. Native alias joins require an exact native reference and demonstrated
continuation-home equivalence. Titles, directories, model, PID and timestamps
are never deduplication keys.

Converge external native discovery across proven shared-home account overlays,
including tombstoned owners. If several authoritative app threads already refer
to one native session, preserve their app identities and flag ambiguous control;
native deduplication never merges app histories. Scanner suggestions and rendered
Home/tag/archive filters are not complete inventory. Preserve remote/local graph
edges and nondeleted orphan reachability independently of parent entitlement.

The public engine owns durable SQLite/events/projections, command receipts,
effects, queues, requests, local attachment bytes, checkpoints and ownership
journals. The private database owns product-specific source mappings, indexed
metadata, access grants and bounded delivery receipts. It has no second durable
transcript or profile/membership store. Client caches remain non-authoritative.

Add `resolveT3SessionStateDir` in the public state adapter, resolving beneath
the existing executor's canonical durable state root, in
`t3-sessions/<opaque-storage-key>/`. Retain exact environment IDs in records;
encode/hash directory keys safely. The result must be absolute, outside every
checkout/worktree, with platform owner-only permissions. Engine upgrades keep
the same state directory, native homes and persistent locks. Disposable test
state is separate. Checkpoints' Git refs belong to the admitted repository;
state-directory ownership does not authorize arbitrary repository writes.

New engine-capable sessions created through the existing managed coding bridge
also use this writer. Existing non-engine managed/native sessions keep their
original host and authority until explicit supported migration; do not silently
adopt them to eliminate a display adapter.

One executor-owned child holds the engine state-directory lock. Keep upstream
`serverOwnership.ts`, the per-thread command executor and transaction ordering.
Never open another writable runtime on the same SQLite files. A lost socket,
lease or API process is not proof that the local writer or provider stopped.
Preserve process-generation and native lifetime evidence across reconnects.

## Client wire contract

Consume the pinned `@t3tools/contracts` schemas and Effect implementation. Do not
transcribe large DTOs into zod or flatten them into `ExecutorSessionConversation`.
The source ledger in [overview](overview.md#source-evidence) identifies the
contract files; these exact symbols define encoding and decoding:

| Boundary | Existing authoritative types |
| --- | --- |
| Admission/config | `ExecutionEnvironmentDescriptor`, `ExecutionEnvironmentCapabilities`, `ServerConfig`, `EnvironmentHttpApi`, `WsRpcGroup`, relay/auth schemas |
| Commands | `OrchestrationV2Command`, `OrchestrationV2DispatchCommandResult`, `OrchestrationV2ThreadLaunchInput`, `OrchestrationV2ThreadLaunchResult` |
| Shell | `OrchestrationV2ShellSnapshot`, `OrchestrationV2ShellStreamItem`, `OrchestrationV2ArchivedShellSnapshot`, `OrchestrationV2OlderSettledCursor`, `OrchestrationV2OlderSettledThreadsPage`, `OrchestrationV2ThreadFamily` |
| History | `OrchestrationV2ThreadProjection`, `OrchestrationV2ThreadDetailSnapshot`, `OrchestrationV2ThreadBoundedSnapshot`, `OrchestrationV2ThreadHistoryPage`, `OrchestrationV2ProjectedTurnItem` |
| Streams | `OrchestrationV2SubscribeThreadInput`, `OrchestrationV2ThreadStreamItem`, `OrchestrationV2DomainEvent`, `OrchestrationV2CommandOutputFrame` |
| Requests/files/tools | `OrchestrationV2RuntimeRequest`, provider policy/question types and the original `secretRequest.ts`, `assets.ts`, `chatAttachment.ts`, `terminal.ts`, `review.ts` schemas |

Protocol remains **2**, including `orchestrationProtocol` query and
`x-t3-orchestration-protocol` header. Retain raw HTTP schemas, status codes,
typed error tags, dates, compact ID tables and negotiated optional fields.
Nessie's ordinary `{data: ...}` response wrapper must not wrap these routes.

The public endpoint has the original logical paths below, under an admitted
environment mount. Preserve HTTP query/body codecs from `EnvironmentHttpApi`.

| Logical endpoint | Purpose |
| --- | --- |
| `GET /.well-known/t3/environment` | Stable descriptor, version/migration and truthful capabilities. Verify expected environment before spending bootstrap material. |
| `POST /oauth/token` | Existing form-encoded environment-bootstrap token exchange and raw Bearer/DPoP response. No new human account. |
| `GET /api/auth/session`, ticket endpoints declared by `environmentHttp.ts` | Connection metadata, renewal and audience-scoped socket admission; implement the exact source methods rather than guessing verbs. |
| `POST /api/auth/websocket-ticket/rpc`, `GET /ws` | Short-lived, single-use ticket and Effect RPC transport. |
| `GET /api/orchestration/shell` | Authoritative shell snapshot with sequence. |
| `GET /api/orchestration/threads/:threadId` | Full supported projection read; preserve size limits. |
| `GET /api/orchestration/threads/:threadId/bounded` | Initial projection/window, sequence, history cursor, `hasMoreHistory`, latest local turn ordinal and compact representation flags. |
| `GET /api/orchestration/threads/:threadId/history` | Opaque cursor, optional `throughEntryId`, conversation/activity/work view; return original page schema. |
| `GET /api/orchestration/threads/:threadId/transcript` | Supported bounded transcript artifact read; not an unlimited export or the paging substitute. |
| Minted attachment/asset and session preview/device/speech endpoints | Byte/stream protocols selected from the pinned HTTP contract and host route implementations; each needs the authority below. |

Opaque IDs containing colons, slashes or Unicode must survive encoding once.
Use route codecs; never split an ID by an assumed UUID or decode it twice.

The gateway terminates the public Effect RPC session with `WsRpcGroup` and
authorizes decoded operations before dispatching them through the executor.
Keep Effect JSON `Request`, `Ack`, `Chunk`, `Interrupt` and completion/error
semantics, eight-chunk output windows and multipart socket framing. Cancellation
of an RPC wait/subscription releases demand; it does not implicitly interrupt a
provider run or establish non-delivery of a mutation.

## Public executor transport

Add one bounded, signed session lane alongside the existing wake-only daemon
doorbell. The doorbell continues carrying wake/liveness hints. The session lane
multiplexes finite operations, subscriptions and bytes through the existing
machine-admission/connection-epoch service. No arbitrary local URL, executable,
HTTP header or raw filesystem destination is accepted from a client.

The following is the normative shape of the *internal* envelope. T01 derives
its schema and method/input/output relation from the pinned source. `RpcInput`,
`RpcResult`, `HttpInput` and `HttpResult` below mean schema-derived indexed types,
not `unknown`, hand-written approximations or unchecked JSON.

```ts
type ExecutorT3Source = {
  executorId: string;
  environmentId: EnvironmentId;
  threadId?: ThreadId; // required by every thread-bound operation
};

type ExecutorT3Fence = {
  connectionEpoch: string; // existing decimal-string executor epoch
  runtimeGeneration: string;
  authorityRef: string; // existing captured human/agent authority, never a token
  authorizationDeadline: string;
};

type ExecutorT3Operation =
  | { kind: "rpc"; method: AllowedRpc; input: RpcInput<AllowedRpc> }
  | { kind: "http"; endpoint: AllowedHttp; input: HttpInput<AllowedHttp> }
  | { kind: "bytes"; transferId: string; offset: number; length: number }
  | { kind: "cancel"; targetRequestId: string };

type ExecutorT3Request = {
  transportVersion: 1; // independent of unchanged T3 protocol 2
  requestId: string; // transport correlation; not a replacement command ID
  source: ExecutorT3Source;
  fence: ExecutorT3Fence;
  operation: ExecutorT3Operation;
};

type ExecutorT3Response = {
  requestId: string;
  source: ExecutorT3Source;
  connectionEpoch: string;
  runtimeGeneration: string;
  result:
    | { kind: "result"; value: RpcResult<AllowedRpc> | HttpResult<AllowedHttp> }
    | { kind: "stream"; subscriptionId: string; transportOrdinal: number;
        item: SessionStreamItem }
    | { kind: "bytes"; transferId: string; offset: number; digest: string;
        final: boolean }
    | { kind: "error"; error: TypedSessionFailure };
};
```

Implement `ExecutorT3Operation` and result as *correlated mapped discriminated
unions*, so a method cannot receive another method's input/result. The simplified
generic notation above is explanatory. Binary frames follow a validated transfer
descriptor; raw bytes do not become JSON/base64 transcript events. A descriptor
binds creator, source, resource, direction, digest/length, expiry and allowed
HTTP behavior. Sensitive answers use the existing separately sealed lane.

`SessionStreamItem` is the pinned shell/thread/config/terminal/output/preview
stream union selected by the operation. `transportOrdinal` deduplicates relay
chunks only; it never becomes `afterSequence`. Bound queued serialized bytes,
in-flight credits, per-viewer demand and fair concurrent subscriptions. Exhaustion
returns an explicit retryable capacity error; do not silently serve only the
eight newest viewers. Overflow interrupts a stream for normal source replay.

A replica may receive any client request. The broker resolves the authenticated
executor connection via existing routing/notifications, fences stale replicas
and epochs, and rechecks current human authority before release to the computer.
Use durable operation claims for mutations and a bounded encrypted spool for
delivery; keep transcript durability on the computer. Expired encrypted frames
and sealed payloads must be purged by scheduled cleanup even if the computer
never reconnects. Do not rely on exchange-triggered cleanup alone.

## Command admission, receipts and recovery

Preserve exact `commandId`, `messageId`, `threadId` and any target run/request.
Derived IDs such as `<commandId>:runtime-mode` remain legal; Nessie's UUID action
validator cannot be reused unchanged. A transport request may retry under a new
correlation ID; its application command identity stays fixed.

Receipt identity is `(executorId, environmentId, commandId)`, bound to the
original actor, admitted source/targets and a keyed canonical request
fingerprint. Same ID/body/actor returns the existing result; conflicting reuse
fails. T3 currently replays by command/thread without checking the whole body,
so the broker adds that check before forwarding. Preserve the engine's own
receipt reservation in its event/projection/effect transaction.

| Observed state | What it proves |
| --- | --- |
| Broker persisted / executor received | Durable delivery or receipt at that boundary. No engine/provider acceptance yet. |
| Engine committed `{sequence}` | Application command admitted and its events/projections/effects/receipt committed. This is the only source of the client command sequence. |
| Provider accepted/written | Native transport or SDK input queue accepted the effect. It may not have consumed it. |
| Provider started/consumed | Exact native turn/run is observed processing the input where supported. Do not invent this stage for providers without evidence. |
| Completed/interrupted/failed | Engine reconciles the actual provider outcome and background obligations. RPC success or a button press is insufficient. |
| Outcome unknown | Delivery may have happened. Retain the command and reconcile; do not allocate a new ID or declare safe failure. |

Keep the mobile unsent durable outbox separate from the engine's admitted queue.
Do not concatenate queued inputs or use Codex's experimental external queue to
implement `queue_after_active`. Preserve `queued-run.edit/reorder/cancel/start`,
`queued-message.promote-to-steer`, `queue.resume`, `prepared-run.retry`, explicit
steer/restart targets, queue hold on Stop, and manual continuation lineage.
Honor original `auto` delivery intent when a turn-end race should become a
follow-up; an explicitly stale native target must not steer a newer turn.

On a timeout/error after dispatch, reconcile the engine's receipt with the same
command identity before returning definitive rejection. A v2 dispatch error may
occur after commit. R08 found the mobile outbox still classifies an older error
tag; fix this narrowly in the shared error/reconciliation boundary if the gateway
cannot settle it. Preserve the optimistic message until its committed sequence
or message identity arrives. An expired delivery offer does not undo acceptance.

The existing web send/Continue paths can allocate fresh IDs after response loss,
including browser reload; broker reconciliation cannot recover client identity
that was never retained. Preserve pending command identity before clearing the
draft. Non-command mutations such as run-now, force-stop, project/folder creation
and scratch promotion need their own admitted operation identity and reconciliation.
Queue full edits use explicit empty context to clear it; omitted context means
preserve. Still-queued competing edits follow source arrival order, with old
receipt replay unable to overwrite newer work.

The original engine captures model/options but resolves runtime/interaction modes
from current thread policy when execution starts. This differs from an immutable
captured per-turn mode promise. [A10](gap-audit.md#a09a12-continuity-commands-and-workspace-effects)
requires an explicit coordinator decision and actual provider-policy fixtures;
neither contract is silently substituted for the other.

At restart, run provider-state reconciliation before effect execution. Unknown
pre-crash I/O stays unknown until supported reconciliation. Do not import old
effects as new work, replay live approval answers into a replacement process,
or drain a held queue merely because the network recovered.

## Snapshots, history and stream sequencing

Reuse `EventSink`, `OrchestrationEventStore`, `ProjectionStore`, `ThreadStream`,
`ShellStream`, `LiveStreamBudget`, `WireProjection` and client history merging.
The current event source is `orchestration_events` with application-event
version 2, not the obsolete `orchestration_v2_events` table.

1. Read projection and source high-water sequence in one local transaction.
2. Subscribe/drain the live source before reading replay high-water; replay to
   that boundary and suppress overlap when attaching the live tail.
3. Publish only after commit, in commit order. Never publish a higher sequence
   before an earlier committed update the client still needs.
4. Return a replacement snapshot for future/pruned/oversized cursors. Retain
   `synchronized` even when replay is empty.
5. Preserve source sequences, including valid gaps, separately for each
   environment. Client reducers discard `sequence <= appliedSequence`; relay
   transport numbers and executor epochs must not replace that cursor.
6. Persist the client projection and applied cursor together. Preserve unknown
   event handling, compact ID tables, body-deduplication basis and negotiated
   snapshot fields. Whole-entity updates are not append-only text deltas.

Keep source replay budgets (currently 128 events / 1 MiB fallback), live buffer
defaults (1,000 items / 8 MiB), multipart frame reassembly and cancellation
semantics unless a separately measured compatibility change revises them.
Do not drop domain updates as ephemeral Nessie realtime events. Status-only
`executor.session.changed` remains an authorized hint to refresh the index.

`historyCursor` is opaque and distinct from `snapshotSequence`, terminal offsets,
checkpoint IDs, inventory cursors and older-settled keysets. Preserve projected
row `position`, `visibility`, `sourceThreadId`, `sourceItemId` and `item`.
Inherited rows deduplicate by their full source identity. Preserve conversation,
activity and deferred-work paging, jump-through-entry loading, pending requests
outside the visible window and stale-page guards. Paging bounds a response;
it must not cap retention at 200 messages, 30 days or 5,000 sessions.

An initial shell may omit older settled threads and idle descendants only when
the corresponding `getOlderSettledThreads` and `getThreadFamily` recovery methods
work. Preserve archive reads (currently unpaged), explicit project filters,
search limits and tombstones. Search is not exhaustive inventory. Cold detail
lookup must not depend on the newest loaded list page.

Validate encoded frames without mutating the retained forwarding representation.
Compact codecs expand/delete ID tables, and unknown-event sentinels are decode-only;
arbitrary client decode/re-encode is not a lossless relay. Keep original encoded
future events where compatible and reject malformed known events. Metadata-only
shell enrichment never advances sequence or replaces thread structure. Source
continuity changes require authoritative reset even with equal/higher high-water;
API replica changes alone do not reset the source history.

A lost executor lane behind a healthy public gateway must invalidate the client
session or return an original-compatible retryable subscription error. Original
transport-failure handling otherwise waits for another session indefinitely.
Offline/recovering/capacity failure is never definitive thread absence. Preserve
per-subscription body-dedupe basis, detail hydration, partial-frame connection scope
and source ACK budgets through every relay stage.

## Authority and security

C01's integrated repair uses UOA admission, exact-team sharing roster and
post-admission display mechanisms. Do not repeat the old session-reader defect
as current. C06 must still apply that entitlement boundary to legacy
`listExecutorCodingSessions` and `getExecutorAccessView` metadata projections;
computer administration grants no private-session inventory. C04's integrated
stable-subject migration and vault-authority source still await focused runtime
verification. Retain only stable UOA references and product-specific grants;
ambiguous legacy subjects fail closed. Never refill membership/profile mirrors.

Every discovery, token exchange, upgrade, method, referenced target, history
page, file mint/read and stream is admitted through the canonical selected-team
and session services. Mutations/upgrades use fresh authority; reads honor the
existing bounded UOA deadline (at most 60 seconds). Revalidate delayed mutations
at delivery and host policy at execution. An org owner/admin has no personal
coding-control override. The private computer's pairing owner controls it;
existing admitted agent/ticket contexts keep their narrower authority.

Full-environment T3 access is owner-only. A shared session viewer gets only the
canonical session read service, never an unrestricted environment token.
Its shell/search/family/title/history/asset results filter every referenced
thread; an unshared ancestor, sibling, child or another computer's remote child
is not implied by the share. Shared readers cannot open terminals, write files,
answer requests or mint upload/operate capabilities. Extend compatible
session-restricted endpoints only with this same enforcement.

The allowlist is generated from an explicit capability ledger, not `WsRpcGroup`
in full. Required session families are:

- Config/probe and minimal auth/access renewal; shell/thread/history/family,
  archive/settled/search/turn-item/command-output reads; launch and permitted
  `OrchestrationV2Command` discriminants.
- Session provider/model/mode/skill discovery and selection; no provider token
  export, account import, arbitrary install/update or global account management.
- Request responses/dismissal and `secrets.answerRequest`; attachments/assets;
  admitted project/filesystem operations; workspace/VCS/review/checkpoints;
  session-linked PR actions; terminal and session output/input services.
- Session-local agent tools, children, peer forwarding and completion/wait
  facilities under existing granted authority. A route's environment target is
  routing data, never a grant to another computer.

Internal completion/progress/provider-record commands are engine-owned, even
where the upstream public union contains them. A client cannot forge
`prepared-run.progress/fail`, title regeneration completion, notification
acceptance, delegated completion acknowledgements or provider ownership records.
Separate genuine client operations from internal reactors in the generated ledger.
Deny telemetry, usage/rates/quotas, billing, maintenance, raw diagnostics,
unrestricted process signaling and T3 account/access administration. Do not
advertise their optional flags. Required schema fields retain valid source
semantics without adding collection or display; do not manufacture fake zeroes.

Admission is input-aware: T01's newer ledger classifies all 76 settings fields,
selects only three model preference writes and rejects mixed forbidden patches.
Refresh can open a provider session or unlock secrets, device listing can restart
or install tools, and activity reporting drives functional demand. Bind their
classified owners before advertising them; names/read hints are not privileges.
MCP app source item/provider session and destination conversation, stored schedule
targets, workflow files, attachments and threadless devices all require resolved
resource relations. Ancestry, known workspace and a sanitized filename are not grants.

No logs, notifications, fingerprints readable by operators or general realtime
channels contain secret bodies, full transcripts, ticket/capability query strings
or unrestricted host paths. Existing encryption at rest is not end-to-end
encryption; state that accurately. Closing remote access on revocation is
different from proving a disconnected computer's provider stopped. Retain
durable withdrawal/fence work and independent stop evidence.

## Environment routing, authentication and the client patch

Use the existing Nessie HTTPS/WSS API origin with an environment mount:
`/t3/environments/<opaque-route-key>/`. The route key resolves a server-owned
executor/environment binding and grants nothing. Selected team and user come
from current admission. Do not encode ownership in an unchecked path or let the
client supply a local upstream host. No wildcard DNS rollout is presumed.

This requires a small shared URL-layer patch. Current T3 helpers reset the base
pathname to `/`, and raw asset URL resolution can do the same. The patch must
preserve a canonical trailing-slash environment base and append logical endpoint
paths exactly once. Gateway-minted byte URLs are fully mounted public URLs;
never expose a computer-local URL. An already mounted path must not be prefixed
twice. Root-origin existing T3 connections keep their behavior. Test descriptor,
OAuth, snapshots, history, RPC sockets, assets, uploads and preview streams.

Implement at the existing URL boundaries: `packages/shared/src/advertisedEndpoint.ts`,
`remote.ts`; `packages/client-runtime/src/environment/endpoint.ts`, `rpc/http.ts`,
`authorization/remote.ts`, and `state/assets.ts`. Audit actual upload/media and
preview URL consumers against this contract. Use the final public HTTPS URL for
DPoP `htu` and WebSocket proof, with existing trusted-proxy handling; local proxy
paths are not proof targets. Preserve explicit `wsBaseUrl` including `/ws`.

Back relay-shaped discovery/status/connect with the canonical Nessie executor
index. Owner-entitled online and offline computers remain discoverable. Preserve
raw `{environments: [...]}` and connect `{environmentId, endpoint, credential,
expiresAt}` shapes where used. The existing direct bearer platform-registration
seam is the preferred small fork adapter; DPoP relay targets remain supported
if the fork uses that route. Do not fake a Clerk user to satisfy relay code.

Bootstrap credentials are short-lived, one-use, audience/environment bound;
exchanged access is bound to UOA subject, org/team, executor, environment and
grants. Socket tickets also bind audience, session and proof key where used.
Renew only for the same current subject and authority. Wrong descriptors fail
before credential consumption. A new executor epoch requires renewed admission,
not replay of a stale host grant. Reassignment/removal/revocation closes active
streams and invalidates byte capabilities as well as future connections.

The exact [fork file inventory](delivery.md#minimal-t3-client-change-inventory)
keeps session screens, reducers, outbox and history controllers reusable.

## Import and handoff

Use separate durable import and ownership state, never `status: working` as an
ownership signal:

```text
discovered -> importing -> history_ready
history_ready -> handoff_requested -> previous_owner_stopped
previous_owner_stopped -> acquiring_native_owner -> executor_owned
any unproven step -> blocked_with_reason (history remains readable)
executor_owned -> stopping -> stopped_proven
```

Import records bind source computer/environment, schema/migration, capture
generation, source high-water and exact identity graph. Inventory pages have
stable traversal and a completion fence. Interrupted import retains its previous
complete state; omission is never deletion without authoritative completion or
an explicit tombstone. Include all retained nondeleted v2 app threads, including
empty ones and those with multiple provider threads; hydrate legacy history
idempotently through reused code. Keep fork ancestry/source-run boundaries and
pre-rewind inherited content. A metadata preview is not the transcript.

Legacy completion markers and process caches belong to the captured generation.
After source advancement/final handoff capture, revalidate hydration instead of
reusing an earlier `transcript_imported_at` or confirmed-thread cache. Keep
capture failure/inaccessible source distinct from complete empty inventory, and
preserve retained app rows even when their workspace/provider is unavailable.
Quarantine webhook pending snapshots/dedupe/relay journals as well as schedule
rows and the effect outbox; constructing an import-only composition launches nothing.

Never open an online source database with migrations/writes enabled. Capture a
consistent read transaction or supported SQLite backup including WAL semantics
to private staging outside worktrees. Schema upgrade/hydration runs only on that
staging data. Copy only admitted session data and associated files, not whole
credential-bearing homes or executable effect/command queues. Imported live
requests are historical/non-answerable until the owning engine proves live
callback affinity. Schedules, effects and pending user input do not execute as
a side effect of import.

The reused engine retains imported source sequences in a separate environment
namespace; subsequent ownership must continue a source sequence strictly beyond
its captured high-water. Never interleave imported events from independent
sources. A full quiescent engine-state adoption, if implemented, requires a
supported stop/export contract and a recovery manifest that quarantines old
effects and live callbacks. It is not a raw database replacement.

Handoff requires fresh explicit owner authority for that session, a supported
release/stop of its previous writer, independent generation-based stop proof,
final stable history capture, and acquisition of the exact native continuation
key. Codex `thread/resume` must honor writer refusal; never remove locks or fork
on conflict. Claude database import does not prove external process exclusion;
require stopped-owner evidence before SDK resume. If either provider cannot
prove safe handoff, retain history-only access and report the blocker.

Rebind source T3 local MCP/tool endpoints to the executor-owned equivalents;
saved bearer material is not imported. Preserve app/native/run lineage across
continuation, provider transitions and credential overlays. Fresh context and
user-requested fork are explicit commands with their original semantics, not
fallbacks after failed resume. This assignment authorizes no live takeover.

## Requests, files, workspace and terminal boundaries

Reuse runtime request records, `responseCapability` (`live` with provider-session
affinity, `message`, `not_resumable`), original choices/values and callbacks.
T3 commits request resolution before asynchronous provider delivery. Delivery
failure remains a timeline error; do not reopen a resolved card as if it had
never been answered. Restart may recover a question as a message response or
expire a live approval. Never create a second independent request book for an
engine-owned request. Permission decisions cannot widen the admitted roots or
custody policy; `acceptAlways` is not blindly equated with Nessie's session grant.

Preserve structural sensitivity and validate original form types, requiredness,
counts and exact option/custom/empty/omitted values before resolution. Ordinary
and sensitive fields in one form take separate lanes. C05 currently refuses
native masked questions until the real canonical port exists; that refusal
does not discharge P16/P17. MCP consent cannot infer scope from prose/defaults,
and permission review must show the actual native filesystem/network payload.
Interactive MCP apps retain their original callable-tool/provider binding and
confirmations, with both source and destination authorized. Sensitive app input
uses canonical capture/reference delivery or explicit refusal.

Plans remain typed artifacts. Implementing a plan is a normal default-mode turn
with `sourcePlanRef`, validated against the active plan/project. Mobile currently
copies/saves plans; its existing card does not have web's implementation button.
Keep dedicated secret requests separate from ordinary persisted question answers.
Every supplied coding-session secret must be saved through Nessie's existing
internal security secret storage, using its canonical authorized vault write
path. Persist only the scoped vault reference and nonsensitive delivery metadata
in the session boundary; do not add a T3 vault or store secret values as question
answers, transcripts, receipts, drafts or logs. Vault persistence and provider
delivery are separate outcomes: a storage failure cannot report Save succeeded,
and an uncertain delivery cannot create another vault entry on retry.
Use existing sealed host delivery, owner-only files/DACLs, short-lived one-use
references and erasure of delivery material on delivery/expiry. That erasure
does not delete the canonical saved secret. Reuse, rotation, deletion and access
remain governed by the internal secret store and fresh UOA-backed authority.

The G02 source audit confirms that this port is not ready-made. Canonical bytes
live in Infisical; `Secret`/`SecretRecord`/`SecretGrant` contain metadata only.
`putSecretInVault` is a low-level write with a fresh random reference per call,
not an authorized or idempotent session Save operation. The existing Secrets
route performs human admission, scope/lock checks, vault write, metadata write
and metadata-only audit. C04's integrated UOA-backed authority source and stable
subject migration replace the old membership readers; V02 must verify that source
before T13 relies on it. Product project grants remain separate from UOA membership.

The current vault API has put/replace/remove/reference operations and no
saved-secret read/use/delivery broker. T13 must implement that scoped boundary
and idempotent session save above the canonical storage; temporary sealed
executor answers alone do not satisfy persistence. Cover both T3's cardless
`request_secret(value)` save path and provider-reference answers. An unresolved
rollback cleanup must remain recoverable evidence rather than a false clean
result. Keep the engine port required until these real services are integrated.

The same canonical contract covers configured references, masked question fields,
cardless/pasted-secret handling, supported MCP app credential forms, webhook
signatures, credential-bearing repository/provider inputs and any retained
link-code intake. No alternate legacy bridge or settings writer may report a save
or deliver supplied secrets first. Prior chat/SDK/native retention is a separate
unproved boundary; later source redaction does not erase previously retained bytes.

Preserve `attachments.createUploadUrl` and raw-byte POST, exact byte count/digest,
expiry, idempotent identical upload and conflicting-byte refusal. Claim pending
files into the exact thread for initial sends, queue edits and question answers.
Reconcile ambiguous commands before removing claimed bytes. Preserve attachment-
only sends, cancellation, sidecars and generated image/tool-output resources.
Provider input must receive host-readable admitted bytes/paths. If server
retention is introduced, use the existing FileService/session access arm and
canonicalize transformed bytes and metadata together; no parallel blob store.

Asset mint and byte reads recheck authority and resource ownership, including
Range/HEAD behavior, expiry and cancellation. Confine workspace paths to reviewed
roots, canonicalize symlinks and enforce UNC/network restrictions. T3 absolute
host-media access is not a general file grant. Native export follows the existing
web-authenticated byte-transfer contract, with no bearer URL handed to a wrapper.

Workspace launch preserves `root`, `existing_worktree`, `worktree`, project setup,
progress, cancellation and idempotent thread/worktree preparation. Review keeps
working-tree/branch-range/commit comparisons, file identities, hashes, truncation
and lazy contents. Checkpoint rollback coordinates provider conversation and
optional files, retains audit history and refuses shared-workspace restoration.
It is not sandbox promotion or a plain Git reset.

Scratch creation/promotion and clone preparation are real pre-launch operations.
Promotion covers active/archived sibling sessions and schedules, with retry-safe
partial adoption. Review line comments remain structured composer context; PR
watch requires scoped reactors and finalization hooks, not only stored metadata.
Native rollback, file changes and projection commit reconcile separately after
failure. Conversation-only rewind must not recreate a missing worktree.

Interactive terminal operations (`open/attach/observe/write/resize/clear/close`)
are separate from coding messages and the existing read-only raw terminal
viewer. Bind thread, terminal and workspace; require operation authority and
local process admission. Preserve resume and metadata/output behavior. A shared
reader may observe admitted existing output but cannot create a PTY. Session
browser/device/voice streams use equivalent resource-specific grants and native
lifecycle proof. Their presence does not authorize installs, release actions or
arbitrary host commands through a generic proxy.

The excluded T3 preview-service composition is not an engine dependency.
Session-linked preview behavior requires a narrowed adapter to existing Nessie
browser/output services and its supported byte/resource protocol. Keep its
capability unavailable until that adapter is proven; do not start the T3 product
preview services merely because the client has a preview route.

Device requests without a thread resolve a stored admitted resource association;
environment-wide state is filtered before delivery. Browser/device/voice and parser
children use fixed native admission/stop ports. Voice preserves its explicitly
selected transcription computer, which may differ from the coding computer, and
never falls back silently. [The audit contract](gap-audit.md) specifies the
resource matrix, terminal recovery and byte-protocol conditions before binding.

Delayed schedules and local/remote session tools re-admit captured authority at
each occurrence/use. Persist remote-launch intent before destination I/O; retain
stop debt independently from denied links, command acknowledgement or late results.
Pause/delete/wait cancellation does not stop already dispatched work. Manual
run-now and webhook HMAC use need explicit idempotency and canonical credential
ports. Functional demand leases remain ephemeral; no analytics collection follows.
