# Session page tools

Status: authored source, not qualified delivery. This tranche adds a current-page
adapter for the existing native session facade. It does not bind the T3 engine,
classify application sources, or establish three-source parity. No compiler,
package test, browser, native app or provider has run for this tranche; the
coordinator's serial qualification window is still required.

## Home and shared dispatch

`ExecutorSessionWatch` is the owning surface. Both Dev's session route and
Computers → Sessions render it. `useSessionSiteAgent` registers its tools through
`useSiteAgentCapabilities` and the existing hosted-page registry. The existing
SDK publishes that registry through native WebMCP when available and uses it
directly for the protected page assistant otherwise. There is no substitute
browser API, generic HTTP tool, alternate session service or caller-selected URL.

`createExecutorSessionTransport` is shared by the screen's view/action hooks and
these tools. It uses the ordinary selected-team API client and the canonical
server authorization handlers. Browser state, a visible control and the local
`active` callback are presentation fences, never authority evidence.

The shared registration hook accepts an optional `scopeKey`. A changed team
content generation, computer or session retires the old registration even when
the next page advertises identical tool schemas. The SDK independently fences
document, foreground root, capability fingerprint and cancellation. The adapter
checks its mounted team/page before and after asynchronous reads and writes.

Inspection creates an opaque observation of the current native snapshot.
Subsequent content reads and new actions re-read the canonical view and compare
the observed content, requests and capabilities. Presentation checks reject
disabled composer/request controls. Current server authorization still decides
every operation, including after local caches or grants change.

## Canonical operation coverage

`base` below is
`/api/executors/:executorId/coding-sessions/:sessionId`. Both identifiers come
from the mounted route, never from tool arguments. All seven tools are finite.
The view contract is `ExecutorSessionViewResponseSchema`; action input and
receipt contracts are `ExecutorSessionActionBodySchema` and
`ExecutorSessionActionStatusSchema`.

| Tool | Canonical operation and input | Result / grant / retry |
| --- | --- | --- |
| `coding_session_inspect` | `GET base/view?conversation=1`; empty input | Fresh capability/request summary and opaque observation. Session-read authority. Explicit unavailable operation inventory. |
| `coding_session_read` | Same view; observation, message/part indexes, optional text offset | One original recent-snapshot part, original message ID/role, bounded text and next offset. Read authority. Snapshot changes require inspection again; this is not retained-history paging. |
| `coding_session_request` | Same view; observation, exact request ID, field, optional index/offset | Original nonsensitive field, question/options, or eight file-change descriptors. Read authority. Secret/masked requests refuse. This is not file download or general review access. |
| `coding_session_send` | `POST base/actions`; observation, UUID `id`, exact `managed`/`queue`/`push` mode and message | Canonical receipt. Current owner interaction, online state, current advertised mode and enabled composer required. Pending approvals require an explicit answer; pending secret requests require secure ingress. |
| `coding_session_interrupt` | Same POST with `{id, kind:'interrupt'}` | Canonical receipt; current owner, online, advertised interrupt and enabled composer required. It does not imply the provider has stopped. |
| `coding_session_answer` | Same POST with `{id, kind:'answer', answer}`; observation required | Canonical receipt. Uses `executorSessionAnswerProblem` for exact current request/decision/question validation. Current owner and enabled request controls required. Raw secrets and masked questions cannot enter this tool. |
| `coding_session_status` | `GET base/actions/:id`; exact UUID | Canonical `pending`, `accepted`, `failed`, `outcome_unknown` or `expired` receipt. The server decides receipt-read access. No dispatch or cancellation. |

Inputs are strict JSON schemas with a 16,000-byte total bound. Read text chunks
contain at most 4,000 UTF-16 code units. Structured results have a 24,000-byte
bound; oversized structures report `result_exceeds_page_limit` rather than
silently dropping fields. No costs, token counts, quotas, ownership keys or
person records are added to tool results.

A new mutation uses one caller-supplied UUID. The adapter retains at most 32
in-memory input fingerprints, not answer/message payloads. A repeated ID with
different input refuses; identical repetition reads that ID's receipt without
redispatch. A lost response or cancellation after POST reports unknown and
directs the caller to `coding_session_status`. This adapter does not automatically
resubmit a missing receipt. Reloading loses local attempt bookkeeping; canonical
server idempotency and current authorization remain mandatory. Browser abort,
page retirement or stream cancellation must never be interpreted as stopping
already accepted provider work.

## Required integration, still unavailable

### Canonical checkpoints supplied by the coordinator

These checkpoints have been inspected read-only. They are not ancestors of this
WebMCP branch, and the executor pin remains unchanged. Full binding waits for the
parent-integrated base; do not cherry-pick competing owner branches or reproduce
their schemas locally.

| Checkpoint | Canonical exports and entry point | Binding consequence |
| --- | --- | --- |
| Private `6de5604ee0b7c0f6d3a629b97c75f99da9625be2` | `listExecutorSessionCatalog(prisma, actor, query)`, `GET /api/executor-sessions/catalog`, `ExecutorSessionCatalogQuerySchema`, `ExecutorSessionCatalogSchema`, `nativeSessionCatalogKey`; browser `useDevTasks`, `mergeSessionCatalogPages`, `sessionCatalogPath` | Reuse these definitions and the rendered catalog owner's filter/order/paging. The inspected contract reports native sections as `reported` subsets and T3 as `unavailable` with `required_retained_read_producers`. Actual Codex/Claude source identity producers remain separately owned. |
| Public `f05dac55dfc2c8edef47deb68b838ccee977516a` | `tool-catalog.ts`: `executorT3ToolOperations`, `executorT3ToolInputSchema`, `decodeExecutorT3ToolInput`; `tool-history.ts`: `executorT3HistoryTools`, exported through `@nessie/executor-protocol/t3-session` and the private schemas subpath | Reuse the exact named-method/command codecs and original identifiers. Keep the five HTTP history codecs separate from RPC codecs. This inventory is not a handler registry or proof of availability. |
| Private `e4f6b3bba8346140abe25a3d38cb5efd532b90a3` | `@nessie/executor-manage/coding-session-tools`: `CodingSessionToolGateway`, `boundCodingSessionTools`, `callCodingSessionTool` | The inspected checkpoint defines the gateway interface but supplies no production implementation. Its common adapter exposes only genuinely bound finite operations; streams require their separate resource owner. A browser facade must reach that same admitted service, not instantiate a server authority callback in the browser. |

The MCP owner owns migration `08000` and the existing consent flow for
`coding_sessions_read` / `coding_sessions_execute`. WebMCP does not duplicate
those scopes, migrate consent, or grant either scope through page registration.
The detail owner has the `ExecutorSessionWatch` and `scopeKey` integration hunks.

After the parent supplies the integrated base, reconcile each operation against
its actual canonical handler and current page control. Add catalog discovery,
filter and continuation tools using the canonical catalog contracts; retain
source section order and original paging state. For T3 operations, reuse each
named schema and require its concrete admitted backend binding. Keep HTTP
history, sealed answers and resource streams unavailable until their respective
handlers exist. Record UI/WebMCP/MCP execution evidence separately per operation;
there is no collective "all session tools enabled" state.

### Issuer enrollment and prospective import tools

The coordinator assigned the WebMCP part of issuer enrollment/import to this
tranche. The retained-owner worker owns the canonical API and schemas; the
source-list worker owns the existing human review surface. Their dependent
exports must be committed and parent-integrated before this browser binds them.
No enrollment payload, consent token, grant schema or second review UI is
defined in this tranche.

| Operation family | Tool boundary | Required canonical dependency |
| --- | --- | --- |
| Issuer discovery | Finite, metadata-only read under actual caller grants | Retained-owner discovery schema, safe field projection and current selected-team authorization |
| Enrollment request | Request a review; never approve it | Canonical request input/result, durable operation identity and retry/status contract |
| Enrollment status | Read the existing request/issuer state; never infer enrollment from a local key | Canonical status schema and current caller grant |
| Issuer revoke | Revoke only within the caller's actual grant; reconcile uncertain delivery | Canonical revoke operation, generation fence and receipt/status contract |
| Import challenge | Request the canonical challenge for the exact admitted source | Canonical challenge input/result and replay/expiry semantics; no fabricated source-owner confirmation |
| Import grant status/revoke | Read or revoke the exact prospective grant within current authority | Canonical grant-status/revoke schemas, generation and idempotency rules |
| Affirmative enrollment approval | **Human-only; no semantic tool or generic page automation** | Existing human review surface with fresh UOA approval bound to `actionDigest` |
| Local source-owner confirmation | **Human-only; no semantic tool or generic page automation** | Actual native source-owner confirmation; independent native key-possession proof |

Omitting an affirmative semantic tool is insufficient if `page_click` can still
press its button. The UI owner must use the existing `data-nessie-private` fence
on those human-only controls/containers so page inspection, fill, click and
registered capabilities cannot operate them. Safe discovery/status controls can
remain separately reachable. A DOM privacy marker is a browser fence, not proof
of human approval: the canonical API must still require the fresh UOA
`actionDigest`-bound action and independent native possession evidence.

The exact enrollment/import export names, routes, safe result fields, grant
checks and mutation retry contracts have been requested directly from the API
owner. They are not yet committed dependencies in this branch; these rows do
not advertise available tools. The UI owner has the narrow registration-hook
request and owns the human-only control marking. MCP grant and consent ownership
remains with the MCP worker.

The API owner's pending challenge input accepts only `requestId`,
`issuerEnrollmentId`, `selection`, `acceptedBaseline` and `grantExpiresAtMs`.
The server derives source identity and capture metadata from the approved
enrollment; a tool must not invent either. The returned full challenge retains
its canonical `challengeId`, which is also the `grantId`. Grant reload uses the
owner's review schema and executor-scoped list endpoint. These are dependency
requirements, not a locally defined schema or evidence that the endpoints are
integrated here.

The existing native-session semantic adapter now calls
`sessionPageControlBlocked`, reusing the browser SDK's exported
`isSiteAgentVisible` predicate. A private, hidden, inert, removed or disabled
request/composer control cannot be operated through an outer page registration.
The local rendered scope fixture covers those fences. This is a browser control
check, not an issuer approval implementation or proof of canonical authorization.

### Input-dependent VCS policy

Private gateway checkpoint `c614d8e63550767f57baba7d96990ac4b9e7e7bc` exports `t3GatewayOperation` and
`t3GatewayRequestPolicy`. Its `vcs.listRefs` operation has a combined
`readOnlyHint: false` descriptor and a conditional refresh policy:

| Decoded `refresh` | Authorization | Receipt |
| --- | --- | --- |
| Omitted or `false` | Read | None |
| Exactly `true` | Mutation | `durable-command-or-delivery`, with retained `commandId` |

Public checkpoint `c060412acb6673d3009e7ecfde3db6b68be5278b` now exports
`executorT3RpcOperationPolicy(method: ExecutorT3Method)` and
`executorT3RpcInputPolicy(decodedRequest)` through
`@nessie/executor-protocol/t3-session`. The latter takes correlated
`{method, input}` and does not require caller-supplied transport fences. The
operation descriptor returns `authority`, `receipt`, `inputPolicies` and
`annotations`; the resolved input policy also returns `admission` and preserves
the owner requirement. The named tool JSON schema carries the conditional
`commandId` requirement, and `decodeExecutorT3ToolInput` rejects a missing
required receipt ID after original-codec decoding. The common gateway remains
responsible for actual scope admission.

These Git objects were read without changing the submodule pin or binding them
into this branch. Consume the shared exports after parent integration; do not
duplicate the boolean rule in the browser or derive actual authority from the
combined descriptor hint. A `commandId` alone grants no authority. The existing
page capability validator uses `@cfworker/json-schema` and retains complete
schemas, including the conditional `allOf`/`if`/`then`; no simplified browser
schema is needed. Policy-specific runtime validation here remains unrun.

The current legacy view exposes a provider (`session.agent`), not an application
source. Inspection therefore returns `source: null, sourceState: 'not_reported'`.
Neither Codex nor Claude provider selection may be used to manufacture T3/native
source identity. Original environment/thread/root IDs must come from the admitted
source facade. No identity or transcript is merged by title, folder or provider.

| Remaining capability | Required producer / contract |
| --- | --- |
| T3/Codex/Claude discovery, explicit source filter and order | Integrate the canonical catalog checkpoint above, then its actual source identity producers and admitted T3 catalog. Preserve source-bound cursors, groups/order, archived/nested membership and honest completeness. The catalog checkpoint is not yet integrated into this branch. |
| Complete retained/history pages and reconnect | T08/T09 admitted history transport using the original `@nessie/t3-session-source/contracts` request/results and reducers, not the current 200-message snapshot. |
| Create, queue edit/reorder, lifecycle, lineage | Integrate the named operation/schema exports and the canonical gateway adapter above, then the actual T09/T12 admitted handlers and receipts. No generic callback binding is supplied here. |
| Secret use/delivery | T13 canonical authorized session-save/use reference lane, original field ordinals and receipts. The existing legacy raw-secret action body is deliberately absent from tool schemas. No opaque-reference success is fabricated. |
| Files, review and interactive resources | Integrated T14–T16 authorized resource operations and bounded handles, with producing/destination identity, revocation and expiry. Request diff/file descriptors do not implement these capabilities. |
| Live subscriptions | T09 original finite/stream discrimination and admitted bounded resource handles with sequence resume, cancellation and generation fencing. No unbounded tool stream or second polling service is introduced. |
| Internal/external MCP | Separate MCP owner registers canonical operations. These browser tools do not bypass MCP grants or stand in for that delivery. |

The requested full coverage inventory remains open until those integrations are
available and exercised through UI, WebMCP and MCP. This tranche must not be
reported as delivered T3 sessions or full native parity.

## Qualification

The existing render-free `@nessie/admin test:site-agents` Turbo task includes
`test/session-site-agent.test.ts`. It exercises the actual hosted registration,
shared transport paths and native action validator with controlled API outcomes:
normal send/answer/read, withheld source, masked refusal, disabled controls,
stale content, revoked page, cancellation and same-ID recovery. These are not
server authorization, live provider or installed-browser proofs.

`test/session-capability-scope.test.ts` belongs to the local `test:ui:site-agents`
task; it renders the actual registration hook and checks same-schema session/team
retirement and disposal. UI tests remain outside CI.

The local `pnpm --filter @nessie/admin test:e2e:session-webmcp` journey mounts the
existing routed Dev fixture and real screen/facades. It drives the actual hosted
`page_inspect` → `page_tool_execute` dispatcher at 1280 and 390 px. It checks
managed/queue/push, read-only reads, denied access, opaque secret prerequisites,
structured approvals, lost responses, receipt recovery and team revocation.
`SITE_AGENT_NATIVE_WEBMCP=1` requires the installed browser's native discovery
API and runs with `WebMCP,WebMCPTesting`; it refuses a missing API instead of
installing a substitute. `SESSION_WEBMCP_EVIDENCE_DIR` must point outside the
worktree; receipts record the source SHA and browser version. Controlled API
responses do not prove UOA, source admission, native custody or provider delivery.

Before qualification, the parent must grant its serial Maxis lane, verify at
least 12 GiB free, and prepare this worktree's own frozen dependencies and built
package inputs. Do not reuse sibling output directories. Proposed commands:

```powershell
# DATABASE_URL must name the coordinator-assigned isolated test database.
$env:NODE_OPTIONS = '--max-old-space-size=5120'
pnpm exec turbo run build --filter=@nessie/admin^... --concurrency=1
$env:NODE_OPTIONS = '--max-old-space-size=512'
pnpm exec turbo run test:site-agents --filter=@nessie/admin --only --concurrency=1
pnpm --filter @nessie/admin test:ui:site-agents
pnpm --filter @nessie/admin test:e2e:session-webmcp
# Repeat the browser command with SITE_AGENT_NATIVE_WEBMCP=1 and CHROMIUM_PATH.
```

The parent owns dependency preparation and exact lane allocation. The browser
command uses this worktree's configured admin port; it may not reuse another
checkout's server. A focused admin typecheck and lint are also outstanding. No
native build is warranted by these browser-only changes. No rendered product
layout or user-facing label changes, so no before/after screenshot pair is
required; actual browser operation remains mandatory.
