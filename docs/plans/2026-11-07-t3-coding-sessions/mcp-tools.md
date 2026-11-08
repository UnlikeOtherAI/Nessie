# Coding session MCP adapters

Status: authored, unqualified source on the 8 November MCP worker branch.
No production gateway is connected. No T3, native Codex or native Claude
operation becomes available from these registrations alone.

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
HTTP dispatch is still a gateway-owner dependency.

## Private transport adapters

`@nessie/executor-manage/coding-session-tools` exports `CodingSessionToolGateway`,
`boundCodingSessionTools` and `callCodingSessionTool`. The interface is an
integration contract, not an authority issuer. There is no implementation of
that gateway in this checkpoint. Its eventual implementation must be the same
canonical service used by the session routes and WebMCP, with fresh selected-team,
source, ownership, sharing, custody, target and revocation admission on each call.
Neither a bound-tool name nor an injected test callback establishes that proof.

External registration is `codingSessionTools(gateway)` inside the existing
`nessieMcpTools` / `buildNessieMcpServer`. With no gateway, it registers no
session tools. With a bound finite operation, it registers a distinct
`nessie_t3_session_*` tool and `nessie_coding_session_schema_get`. The MCP SDK's
outer `arguments` record is checked by the original Effect codec; the schema
lookup returns that codec's full JSON schema, including definitions. This
avoids maintaining a second Zod transcription of original payloads.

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
permissions start unchecked in the shared `PairingDecision` panel, with labels
and explanations in all seven locales. Approval still intersects the original
request with the person's choices; refresh cannot widen that grant.
This source is authored, not migrated or exercised against a running service.

Internal discovery joins `runCatalogMembers` through its optional
`codingSessions` input. The groups are `t3-read`, `t3-execute` and conditional `t3-workspace` under
`coding-sessions`. `executeCodingSessionCatalogTool` requires the exact current
tool grant again. Production run composition and dispatch still need the actual
gateway and canonical per-call grant reader; this checkpoint does not wire a
model-supplied allowlist or give the PA implicit session access.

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

Issuer enrollment and retained-import management tools are assigned to this
adapter owner, using the retained owner's canonical discovery/request/status/
revoke services and exact schemas once integrated. No such handler binding is
present in this checkpoint. Tools may request human review within their actual
grants; they cannot affirm enrollment or confirm local source ownership.
Affirmative approval stays in the existing human review surface, using fresh
UOA approval bound to the action digest; native key possession remains a separate
requirement. Generic page automation must not reach either human affirmative
action. Do not synthesize consent tokens or implement a second approval flow.

| Capability | Source contract in this checkpoint | Required production binding |
| --- | --- | --- |
| T3 retained/archived/nested catalog, search and family | Original finite RPC inventory; five HTTP history descriptors | Admitted source/catalog publication and gateway, preserving groups/order/full paging |
| All/T3/native Codex/native Claude source filter | Agreed canonical `listExecutorSessionCatalog(prisma, actor, {executorId?, source, cursor?, limit?})`, route `/api/executor-sessions/catalog` | Parent-integrated catalog and home identity admission; provider never substitutes for source |
| Native Codex and native Claude reads/control | Existing native bridge remains unchanged | Native owners' admitted operations with exact source IDs and supported receipt semantics |
| T3 create/send/queue/steer/stop/lifecycle | Per-command and per-method original input codecs | Canonical broker, lifecycle handlers and custody; no generic command tool |
| Questions, plans and saved-secret delivery | Sealed answer operation excluded from ordinary tool catalog | T13 canonical save/use/reference broker and original request binding; no plaintext fields |
| Files/workspace/review/lineage | Original supported RPC inventory and schemas | Respective resource owners and original encoded result projection |
| Interactive apps and terminals | Finite inventory; streaming operations withheld | Producing-item/destination admission, secure form boundary and bounded resource service |
| Read and execute grants | Additive enum, explicit OAuth/device consent, seven locales, distinct external checks and internal exact-name grant adapter | Apply/qualify migration and consent; parent-integrated live worker grant composition |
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
graph; this worker has no heavy lane. The [focused gate entry](../../testing/focused-gates.md#coding-session-mcp-adapters)
records the qualification commands and registration dependencies. Consent UI
verification and matching base/final screenshot evidence remain pending; no
screenshots or rendered-success claims are part of this source checkpoint.

The next composition requires parent-integrated T09 ingress and T07 dispatch
producers. `CodingSessionToolGateway.execute(actor, operation, request, {signal?})`
must delegate to those admitted canonical operations, with `boundTools` derived
from real bindings. The live worker grant reader must resolve current exact tool
grants through the existing worker authority on discovery and dispatch. A static
set, test callback, legacy-history grant or tool binding cannot substitute for it.

After integration, exercise both real tool surfaces against all three sources:
full source-filtered paging/history; a permitted create/send/queue/steer/stop;
questions/plans/saved-secret references; file/review/lineage operations; loss after
commit with the same operation ID; revoked owner/share/grant; and resource
reconnect/expiry. Record exact environment/source revisions and distinguish
admission, transport delivery, provider consumption and completion.
