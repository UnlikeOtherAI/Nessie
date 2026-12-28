# Coding session MCP adapters

Status: production registration authored on the 8 November MCP worker branch;
runtime qualification remains pending. External `/mcp` and ordinary worker runs
compose the real T3 finite gateway, including original `orchestration.launchThread`.
Retained issuer/import management keeps
its eight canonical registrations. Neither registration establishes live source,
human or native runtime authority.

## Shared operation inventory

`@nessie/executor-protocol/t3-session` exports `executorT3ToolOperations`,
`executorT3ToolInputSchema` and `decodeExecutorT3ToolInput`. They reuse the
original descriptors and command members from `@nessie/t3-session-source`.
Each tool binds one RPC method or one allowed command discriminant. There is
no arbitrary method, generic command-dispatch or plaintext-secret tool.

The public adapter retains original method, command, environment and thread
identities. It accepts the operation's command ID before a broker fence exists;
the actual broker must supply and admit the connection epoch, generation and
authority. The shared original input-policy filter still rejects mismatched
command IDs, internal provenance, excluded settings and secret reloads.
Decode failures have categorical messages without supplied values or causes.

The five original HTTP history codecs remain separate in
`executorT3HistoryTools`. That inventory includes shell, full projection,
bounded projection, history page and transcript. It does not convert HTTP
string flags to RPC booleans, invent a cursor, or claim an unlimited transcript.
The catalog service binds the shell snapshot below; the other HTTP history
descriptors still require their own production binding.

## Private transport adapters

`@nessie/executor-manage/coding-session-tools` exports `CodingSessionToolGateway`,
`boundCodingSessionTools` and `callCodingSessionTool`. The interface is an
integration contract, not an authority issuer. The root export
`createT3CodingSessionToolGateway` implements the supported finite reads and launch through
the canonical broker, with fresh selected-team, source, ownership, sharing,
custody, all-target and revocation admission on each call.
Neither a bound-tool name nor an injected test callback establishes that proof.

External registration is `codingSessionTools(gateway)` inside the existing
`nessieMcpTools` / `buildNessieMcpServer`. With no gateway, it registers no
session tools. With a bound finite operation, it registers a distinct
`nessie_t3_session_*` tool and `nessie_coding_session_schema_get`. The MCP SDK's
outer `arguments` record is checked by the original Effect codec; the schema
lookup returns that codec's full JSON schema, including definitions. This
avoids maintaining a second Zod transcription of original payloads.

`api/src/routes/mcp-endpoint.ts` constructs that real gateway from the existing
Prisma client, human authority, encryption ring and configured public origin.
It passes the implementation inventory to `buildNessieMcpServer` and the gateway
to each `contextFor(teamActor)`. Existing `admitAgentTeam` still resolves the
actual selected-team actor for every call. The constructor captures no actor.
External tool listing describes implementations, not entitlement or readiness;
schema lookup and invocation require the current credential scope.

The raw RPC read implementation intersection contains
`orchestration.getArchivedShellSnapshot`, `orchestration.getThreadFamily`,
`orchestration.getThreadTitles`, `orchestration.getThreadProjection`,
`orchestration.getOlderSettledThreads` and `orchestration.searchThread`.
Each has its original named tool and input codec,
requires read permission, has no mutation receipt, and may be read again.
Calls are bounded to 30 seconds and 128 KiB of projected finite output. No
conditional VCS method, stream or standalone native-source operation is added by
this composition; these require their own actual handler and authority producers.

### Original launch command

`t3_session_rpc_orchestration_launchThread` joins the same implementation
inventory. External `/mcp` registers it as
`nessie_t3_session_rpc_orchestration_launchThread`; ordinary main and inline
worker execution discover and dispatch it through `attachRunT3Tools` and
`createExecutorToolExecution`. There is no second dispatcher. The UI
`createT3FiniteReadGateway` still excludes launch. The named tool uses the
original input codec, execute policy and `readOnlyHint: false`. Internal callers
need both the protected named operation key and `coding_sessions_execute` in
the current agent policy; external callers need that scope on their current
credential. Read permission alone does not permit launch.

For a worker launch, the run-owned composition supplies the immediate Run from
its execution context. The broker binds that Run's verified Trigger occurrence
and root to the protected initiation reference. It rechecks both against the
original actor, selected team and current Trigger contributors before execution
admission. That reference participates in inspection, receipt and reconciliation
identity. The paired MCP path authenticates the selected-team human grantor and
consumes the current credential and access-token execute scopes. The owner
approves an exact T3 environment and a Nessie sponsor from the program detail
under Your settings → Security → Nessie MCP. The computer's Sessions tab opens
that settings surface. The approval changes no credential scope.
Existing pairs have no automatic sponsor grant.

The protected broker verifies the selected team, reviewer, active program,
current sponsor visibility and named tool grant, and whole-source command
authority. First admission records an explicit human-start Trigger occurrence
for the sponsor with the program's credential ID and exact command-input digest.
The broker's native inspection and command receipt bind that occurrence into
their original authority references. Restoration repeats grant, sponsor, Trigger
and source checks before native effects. An unbound program may reconcile an
eligible historical attempt using its recorded broker identity. It cannot
create a fresh launch.

The gateway requires matching outer and original input `commandId`, preserves
the original input and all extracted targets, and invokes
`reconcileT3LaunchToolOperation` before any runtime selection on every launch.
The producer consumes fresh UOA/private-owner/whole-source and tool authority,
restores original routing only from authenticated encrypted spool bytes, and
compares exact saved input, command, reader and fingerprints. A recorded attempt
returns reconciliation immediately: no runtime lease, dispatch, acknowledgement,
cancellation, renewal or reader reopening. Erased request bytes remain recorded
and unknown; callers cannot supply routing or a first-attempt/retry flag.

Only explicit `disposition: unrecorded` proceeds to current
`admitT3ActorInspectionTarget`, signed `createT3RuntimeLease` and
`executeT3Operation`. That disposition is only a snapshot. Under the executor
lock, the broker's `requireUnrecordedT3Launch` refuses any preexisting inspection,
relay, delivery or receipt, including a changed correlation for the same command.
Two concurrent snapshots cannot dispatch twice. The fresh inspection creator
alone proceeds through protected graph proof and normal command admission.
Original result projection remains owned by the broker. No retained read grant
widens to execution, and tools cannot enroll keys, affirm ownership or submit a
human approval.

`t3ToolLaunchIdentity` derives transport identity from the exact JSON tuple
`[executorId, environmentId, commandId]`. SHA-256 consumes domain, NUL and tuple;
the domains are `nessie.t3.tool-launch.correlation.v1` and
`nessie.t3.tool-launch.reader.v1`. The correlation is `t3-tool-launch:` plus
the full hexadecimal digest; the reader uses the first 128 bits with UUIDv8
version/variant bits. This is not authority or a command fingerprint. Saved
actor, original request, HMAC and routing comparisons remain mandatory. Changed
input with the same command must reach the same identity and be refused by those
comparisons; a transient tool call ID never creates another attempt.

There is no automatic mutation retry. Failures after entering execution return
`CODING_SESSION_OUTCOME_UNKNOWN`, original command ID, correlation and
`retry: reconcile_same_command`. Earlier refusal reports execution unavailable
with unknown prior outcome. The exchange closes only a relay it acquired;
the gateway does not cancel a prior attempt merely because a denied retry used
the same reader. Closed, expired or ambiguous attempts cannot reopen a reader.
`t3LaunchReconciliationToolResult` serializes a freshly projected terminal reply
through the original finite-result serializer during the original mailbox
lease. An expired inspection that never produced a graph or dispatch returns
`not_dispatched` with `start_new_command`. For an unknown outcome, follow
`reconcile_same_command` with the original input. Known availability errors
may also direct the caller to the execution key approval, Nessie Computer
connection or T3 runtime. Unknown returns only canonical
safe receipt evidence, reason, original command/correlation and optional
`statusRead`; its MCP error bit remains true. Neither `admitted` nor
`provider_observed` is terminal success. `statusRead` names the separate original
`getThreadProjection` operation only when the input supplied a thread ID; the
caller still needs that read's current grants and source authority. The gateway
does not perform the read, and a projection is not proof of command success.
The persisted reconciliation producer is now composed in source. Positive live
replay, erased-frame recovery and concurrent first-dispatch qualification remain
pending; no runtime success is implied by this registration.
The finite deadline and 128 KiB tool envelope limit still apply. Oversized
mutation output is unknown, never a successful truncation or proof of no effect.

### Fenced T3 catalog tools

`@nessie/schemas/t3-session/catalog` exports `T3_CATALOG_TOOL_OPERATIONS`,
`T3CatalogToolOperation`, `T3CatalogToolName`, `T3CatalogToolResult`,
`T3_CATALOG_TOOL_MAX_BYTES` and
`projectT3CatalogToolResult(name, input: T3CatalogQuery, raw: unknown)`.
The shared table carries each strict Zod input schema, original method, canonical
grant key, read scope, finite kind, receipt-free retry rule and read-only hint.
WebMCP uses this same table and projection over the existing human UI transport;
it does not call MCP's distinct actor ingress or copy a grant/approval surface.

| Tool name (external prefix `nessie_`) | Query | Canonical grant key |
| --- | --- | --- |
| `t3_catalog_http_orchestration_shellSnapshot` | active, no cursor | `t3_session_http_orchestration_shellSnapshot` |
| `t3_catalog_rpc_orchestration_getOlderSettledThreads` | active, exact cursor required | `t3_session_rpc_orchestration_getOlderSettledThreads` |
| `t3_catalog_rpc_orchestration_getArchivedShellSnapshot` | archive, no cursor | `t3_session_rpc_orchestration_getArchivedShellSnapshot` |
| `t3_catalog_rpc_orchestration_getThreadFamily` | family, original thread ID required | `t3_session_rpc_orchestration_getThreadFamily` |

Each schema requires exact selected executor/environment IDs, defaults only its
fixed view, and rejects caller authority fields. External MCP wraps the shared
schema in `query`, beside the existing selected `teamId`; internal tools accept
that schema directly. Catalog names distinguish this envelope from raw RPC
results without introducing another permission. The shell key joins existing
protected grant-only runtime registry entries. All four require both their
canonical method key and `coding_sessions_read`; execute grants no read access.

The root-exported `callT3CatalogTool` calls the actual
`readExecutorT3CatalogForTool(deps, actor, query, signal)`. `/mcp` supplies its
existing deployment dependencies and freshly admitted selected-team actor.
Worker setup adds the `t3-catalog` group to the existing coding-sessions catalog,
and main/nested execution re-reads protected grants before canonical service
dispatch. No HTTP proxy, callback authority or process-global actor is involved.
The service currently requires whole-source authority even for family reads.

The projection validates the returned executor/environment, original reply
method, snapshot sequence and complete one-to-one Watch identity mappings.
It preserves original encoded rows/order, cursor, publication ID, capture
generation, selection key and runtime/source fence. It passes through canonical
`denied`, `offline`, `stale` and `unavailable` states as errors, never empty success.
Callers keep fences when joining pages; a stale cursor requires a fresh active
snapshot, not an invented continuation. Calls have no mutation receipt or
automatic retry and are bounded to 30 seconds.

The tool ceiling is **131072 UTF-8 bytes including the MCP text envelope**.
Larger output returns `{state:'unavailable', reason:'tool_result_too_large',
limitBytes:131072}`. Nothing is truncated and no completeness is claimed.
Older-settled paging uses the canonical service's original 50-row cursor pages;
the adapter does not choose a smaller limit or synthesize a resource. Archive
and family still have the underlying **8 MiB finite transport limit** and may
hit the smaller tool ceiling first. Large active/archive/family results remain
unavailable through tools until the source/resource owner supplies supported
paging or a bounded authorized resource.

External calls require `coding_sessions_read` for receipt-free operations and
`coding_sessions_execute` for mutating or conditionally mutating operations.
Original owner/read/operate admission remains separate: a read scope cannot
grant access to an owner-only file read. Neither scope implies the other.
The shared `executorT3RpcOperationPolicy` / `executorT3RpcInputPolicy` exports
resolve the gateway's `vcs.listRefs` exception from private `c614d8e635`.
The combined named method advertises `readOnlyHint: false` and the structural
refresh condition. Only decoded `refresh === true` requires execution and a
durable command ID; omitted/false requires read and no receipt. The original
codec rejects string booleans. Both dispatch adapters pass current granted
scopes into `callCodingSessionTool`; it checks the resolved scope after decoding.
An exact internal tool-name grant alone cannot upgrade a read to a refresh.
The additive Prisma migration `20261108008000_coding_session_mcp_scopes`
adds both enum values without changing existing requests or credentials.
OAuth clients must name each scope; absent or foreign-only scope requests retain
the previous defaults and include neither coding scope. Device and consent
schemas and resource metadata use the existing Prisma enum allowlist. Both
permissions can be selected individually in the shared `PairingDecision` panel, with labels
and explanations in all seven locales. Approval still intersects the original
request with the person's choices; refresh cannot widen that grant.
This source is authored, not migrated or exercised against a running service.

Internal discovery joins `runCatalogMembers` through its `codingSessions` input.
The groups are `t3-read`, `t3-execute` and conditional `t3-workspace` under
`coding-sessions`; only implemented, granted operations appear.
`prepareRunExecutorToolset` calls `attachRunT3Tools` with the existing production
dependencies and actual run actor. This run-owned composition reads the persisted
grant predicate for the real implementation inventory before offering names.
The main loop and inline-worker catalog consume it; normal authorization,
confinement and selected-operation filtering remain in their existing paths.
Standing ticket work keeps its existing exact allowlist.

Main and nested calls use `createExecutorToolExecution` with the current
authorized tool actor. Dispatch re-reads the persisted scope and named grant,
checks the run's agent and selected team, then invokes
`executeCodingSessionCatalogTool`. The broker independently consumes the locked
canonical predicate and all source/runtime authority. Setup snapshots never
authorize execution; direct toolset dispatch without the actual actor refuses.
Successful reads stamp the run's requesting-human disclosure scope. Missing
production dependencies or grants add no T3 tools. The PA receives no implicit
coding-session grant.

### Transaction-scoped internal grants

`packages/executor-manage/src/coding-session-actor-grants.ts` exports
`consumeCodingSessionActorGrant(tx, actualActor, {scope, method, command?})`
and `readCodingSessionActorGrantStatus` with the same arguments. Authorization
modules import that source module relatively, avoiding a root barrel cycle.
The consumer returns `Promise<Date | null>`; the current protected boolean
policy has no intrinsic expiry, so success returns `null`. This never allows
skipping a later consumption. The status reader returns `Promise<boolean>`;
true is only a liveness snapshot, never admission, a receipt or a cached grant.

The two scope keys and every canonical finite named operation are registered
as grant-only `SYSTEM_TOOL_DEFINITIONS` entries. Existing organisation builtin
registration and the protected Access controls issue them in `Agent.toolPolicy`.
Worker registry seeding includes `CODING_SESSION_GRANT_DEFINITIONS` without
offering those grant entries as callable builtins or enabling disabled rows.
They are absent from `BUILTIN_TOOL_DEFINITIONS`, so registration neither offers
a blanket function nor claims handler readiness. Generic agent policy edits
cannot manufacture these grants. Both scope and exact operation key must be
explicitly true, including for the PA. Registry rows must be current, enabled,
active builtin entries in the actual actor's organisation. Deleted agents,
cross-organisation rows, missing grants and substituted agent attribution fail.
External credentials and bare human actors are outside this internal consumer.

Consumption takes `acquireAgentToolPolicyLock` from runtime, the same
`agentId:tool_policy` advisory transaction lock re-exported by team-admin's
existing mutation module. It then takes agent/registry row share locks before
reading. Admission must consume it **before executor/source locks**. Source-held
lease checks use the unlocked status reader to avoid reversing that order;
broker dispatch and every pull still use the locking consumer. Both readers
share the same persisted predicate. Neither checks human identity or grants
source access: canonical actor admission still does that for all exact targets.

The caller must recompute scope from the decoded original operation input:
`vcs.listRefs` false/omitted uses read, true uses execute. The consumer maps the
exact original method/command to its canonical named key, never derives it
from a caller tool name. It refuses unknown, mismatched and unsupported stream
operations. It accepts no granted-scopes/tool-IDs snapshot or success callback.

A synchronous process-wide `createT3CodingSessionToolGateway(deps)` is compatible
with these consumers when `boundTools` describes actual finite implementation/
projector availability and every execute admits the current actor, targets and
signed runtime. The constructor is not actor readiness. Per-call factory
admission is not required merely to assemble this implementation inventory;
discovery must still filter it through actual current actor grants. Parent
integration supplies the T07/auth/source producers; live qualification must
still establish positive dispatch against actual authority and signed runtime.

The common adapter preserves the gateway's error bit, makes no automatic retry,
and reports a thrown post-dispatch failure as unknown with the original command
ID. Both callers enforce a 128 KiB UTF-8 finite-result ceiling. Oversized or
malformed output is unavailable/unknown, never a successful truncation or
evidence that a mutation did not happen. The gateway must provide a bounded
authorized resource for large output before such operations can be delivered.

Streams are classified in the public inventory but deliberately excluded from
the finite adapter. A future resource owner must supply scoped open/read/cancel,
expiry, reconnect and per-read revocation before these tools can register.
Cancelling observation must not stop the provider or erase a mutation receipt.

## Capability and integration matrix

Issuer enrollment and retained-import management use the admitted canonical
services through `executeRetainedImportTool` from `@nessie/executor-manage`.
The existing external MCP registry and internal builtin registry dispatch the
same eight named operations. Tools may request human review within their actual
grants; they cannot affirm enrollment or confirm local source ownership.
Affirmative approval stays in the existing human review surface, using fresh
UOA approval bound to the action digest; native key possession remains a separate
requirement. Generic page automation must not reach either human affirmative
action. Do not synthesize consent tokens or implement a second approval flow.

`RETAINED_IMPORT_TOOL_OPERATIONS`, `RetainedImportToolMethod`,
`RetainedImportToolOperation` and `projectRetainedImportToolResult(method, raw)`
are browser-safe public protocol exports, re-exported by `@nessie/schemas`.
Each descriptor carries its strict canonical Zod `inputSchema`, service name,
scope, effect, finite kind and retry rule; consumers use their existing JSON
schema converter. WebMCP consumes the same table and safe projection. The pure
`retainedIssuerReviewPath` and `retainedImportGrantPath` helpers retain the
existing computer Sessions tab URLs; UI owns replacing its helper with a
re-export after parent admission. Review IDs are navigation, never authority.

| Tool name (external prefix `nessie_`) | Method / canonical service | Scope | Retry |
| --- | --- | --- | --- |
| `retained_import_issuers_list` | `discover` / `discoverRetainedImportIssuers` | read | Read again |
| `retained_issuer_enrollment_request` | `requestIssuer` / `createRetainedIssuerEnrollment` | execute | Same request ID and offer |
| `retained_issuer_enrollment_get` | `readIssuer` / `readRetainedIssuerEnrollment` | read | Read again |
| `retained_issuer_enrollment_revoke` | `revokeIssuer` / `revokeRetainedIssuerEnrollment` | execute | Same enrollment ID |
| `retained_import_request` | `requestImport` / `createRetainedImportChallenge` | execute | Same request ID and exact input |
| `retained_import_grants_list` | `listGrants` / `listRetainedImportGrants` | read | Read again |
| `retained_import_grant_get` | `readGrant` / `readRetainedImportGrant` | read | Read again |
| `retained_import_grant_revoke` | `revokeGrant` / `revokeRetainedImportGrant` | execute | Same grant ID |

Scope names above abbreviate `coding_sessions_read` and
`coding_sessions_execute`; neither implies the other. Every dispatch refreshes
human admission and uses the service's current-recipient and selected-team
checks. Internal tools require a live requesting-human private surface and an
explicit per-tool grant, re-read from the existing protected agent policy on
each call. `requiresPersonalAssistantGrant` excludes these tools from the PA's
automatic builtin set, including access summaries; it creates no new grant store.

A person can revoke an enrollment or grant from its existing computer Sessions
review using their signed-in session. The DELETE routes refresh human admission
and match the exact saved recipient in the selected team. They require no
execution scope. When a paired credential carries only coding-session read
access, the MCP revoke call can resolve the same review link after the canonical
read check and returns `RETAINED_REVOCATION_REVIEW_REQUIRED`. The link gives the
person a way to withdraw consent while the credential retains read-only access.
An execute-scoped credential keeps the existing explicitly delegated revoke
operation. Neither path can create consent, execute code, or mint a lease.

Results preserve original source IDs, exact ordered selection, import request ID
and unproven historical ownership. They exclude nonce, public key, recipient,
profile, challenge, native proof and lease tokens. Request replies do not claim
an active grant; get/list return its canonical status. Discovery and grant lists
retain canonical order and the existing 100-item service bounds, with no invented
cursor or full-history claim. Finite dispatch has a 128 KiB result ceiling.
Failures after a mutation may have committed return an unknown outcome with
the original reconciliation ID. No adapter retries automatically or substitutes
a new ID. No tool starts verification or submits approval/local confirmation.

| Capability | Source contract in this checkpoint | Required production binding |
| --- | --- | --- |
| T3 retained/archived/nested catalog, search and family | Six raw finite-read registrations plus four fenced catalog tools through canonical services | Qualify live source/catalog publication and all-target projection; oversized finite catalogs refuse without completeness claims |
| All/T3/native Codex/native Claude source filter | Agreed canonical `listExecutorSessionCatalog(prisma, actor, {executorId?, source, cursor?, limit?})`, route `/api/executor-sessions/catalog` | Parent-integrated catalog and home identity admission; provider never substitutes for source |
| Native Codex and native Claude reads/control | Existing native bridge remains unchanged | Native owners' admitted operations with exact source IDs and supported receipt semantics |
| T3 create/send/queue/steer/stop/lifecycle | Original launch tool registered through the actual broker; other commands remain withheld | Qualify launch inspection/graph/native execution and result projection; remaining handlers and custody must bind separately |
| Questions, plans and saved-secret delivery | Sealed answer operation excluded from ordinary tool catalog | T13 canonical save/use/reference broker and original request binding; no plaintext fields |
| Files/workspace/review/lineage | Original supported RPC inventory and schemas | Respective resource owners and original encoded result projection |
| Interactive apps and terminals | Finite inventory; streaming operations withheld | Producing-item/destination admission, secure form boundary and bounded resource service |
| Read and execute grants | Additive enum, explicit OAuth/device consent, seven locales, external scope checks and live worker named-operation grant composition | Apply/qualify migration and consent; exercise withdrawal against real runtime |
| Retained issuer/import review requests, status and revoke | Eight actual internal/external registrations, canonical service dispatch, fresh admission, exact protected internal grants, safe shared projection | Qualify real UOA/daemon authority, positive enrollment/import/revoke and same-ID recovery; human approval remains outside tools |
| WebMCP | Shared public operation/schema exports available | Browser owner registers its controls through the same canonical gateway |

Nothing here supplies original-human continuity, signs a launch manifest, copies
UOA identity/membership data, elects a native owner or enables a runtime override.
Native associations remain links; they cannot collapse T3 and native identities.

## Authored verification and remaining journeys

The public contract fixture covers named operation inventory, original IDs,
same-ID parsing, wrong command/ID/fence rejection, categorical errors, original
JSON schemas and HTTP history inventory. The private adapter fixture covers
missing/withdrawn bindings, pre-dispatch cancellation, unchanged arguments,
unknown outcomes and UTF-8 output bounds. Internal catalog/dispatch and actual
MCP SDK in-memory wire fixtures cover explicit grants, read-versus-execute denial,
withdrawal and same-ID forwarding. Their synthetic gateways test adapters only;
they do not qualify UOA revocation, receipt deduplication or provider execution.

Issuance fixtures cover explicit request parsing, OAuth consent/token exchange,
rotation/revocation/no-widen for each scope, device approval intersection and
legacy-request preservation. Render-free admin fixtures check independent
summaries in all seven locales. The local headless consent journey mounts the
existing `PairingDecision` and its real selection hook at desktop and phone
widths; it checks unchecked defaults and independent selection, including an
execute-only request. It does not prove authenticated issuance or source access.

No install, build, typecheck, test suite, database, server, browser or provider
journey has run for this checkpoint. Only bounded built-in source parsing and
whitespace checks are permitted. The parent will qualify the combined integrated
graph; this worker has no heavy lane. The [focused gate entry](../../testing/focused-gates/t3-sessions.md#coding-session-mcp-adapters)
records the qualification commands and registration dependencies. Consent UI
verification and matching base/final screenshot evidence remain pending; no
screenshots or rendered-success claims are part of this source checkpoint.

Retained fixtures add public safe-projection/input checks, the real canonical
dispatcher's pre-admission refusals, actual MCP SDK registration/scope withdrawal,
and internal registered dispatch with a live-policy revoke. These fixtures do
not inject successful human admission or native consent. Their denial/retry
assertions are authored and unrun; positive UOA and native journeys remain
pending. Exercise request/get/revoke through both registered surfaces, then
human review through the existing computer panel and protected native Settings,
including expiry, changed selection with the same request ID, scope/policy
withdrawal and transport loss after a committed request.

Grant fixtures add registry/protected-key checks, locking-vs-unlocked predicate
checks, independent scope and exact-command denial, plus a PostgreSQL transaction
fixture for lock contention and post-revoke reconsumption. They are authored,
unrun product-policy checks, not proof of human/source admission. The existing
runtime summary invariant also led to shortening retained tool summaries while
keeping their full descriptions.

The production HTTP fixture `mcp-endpoint-team-admission.test.ts` now exercises
the real endpoint/server/gateway registration and per-team context. The worker
`run-t3-tools.test.ts` exercises actual composition, catalog and canonical
executor dispatch. They check exact supported registration, separate scope and
named grants, withdrawal after discovery, registry disablement, selected-team
substitution and refusal without real source/runtime authority. They use product
database/transport fixtures, never a callback asserting successful gateway
admission. These additions are authored and unrun. The parent owns their combined
qualification and the required worker rebuild; a refused real gateway is not
evidence of a working positive read.

Catalog fixtures add shared strict-query/original-result checks, exact fence and
identity preservation, oversized UTF-8 refusal, protected shell registration,
real HTTP catalog registration and actual worker catalog dispatch with policy,
scope and registry withdrawal. A missing source is read through the real service
and remains denied; no fixture manufactures successful source or human authority.
They are authored and unrun. Positive active/older/archive/family reads and
same-cursor recovery after live revocation still require the root's integrated
runtime and WebMCP browser journey.

Launch additions to `t3-tool-gateway.test.ts`, the real `/mcp` endpoint fixture
and the ordinary worker composition fixture cover the original codec, exact
command equality, target preservation, execute-only registration, read-only
denial, withdrawn policy/registry/team, stable transport identity and same-ID
unavailable retries. They never inject successful authority. These fixtures
are authored and unrun. Positive launch needs the integrated signed inspection,
native graph and SYSTEM creator, broker result projection, and a real provider
journey. Reconciliation serialization fixtures now cover original terminal-error
semantics, observed-but-unknown receipts, erased evidence, exact status targets
and oversized refusal. Actual MCP and main/inline worker fixtures reject caller
retry/disposition/reader/routing fields and refuse attempt/runtime access before
current authority. The broker's integrated PostgreSQL fixtures cover erased
spools and racing first-dispatch snapshots. All new fixtures are authored and
unrun here; no positive replay is claimed. Root must run both focused gates and
rebuild the worker before exercising main and inline agent calls.

After integration, exercise both real tool surfaces against all three sources:
full source-filtered paging/history; a permitted create/send/queue/steer/stop;
questions/plans/saved-secret references; file/review/lineage operations; loss after
commit with the same operation ID; revoked owner/share/grant; and resource
reconnect/expiry. Record exact environment/source revisions and distinguish
admission, transport delivery, provider consumption and completion.
