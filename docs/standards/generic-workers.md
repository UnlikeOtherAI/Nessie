# Generic task workers

The existing work conversation owns a worker assignment. `spawn_subtask` is its
durable entry point; the existing activity view and invocation/run detail are
its doorways. Clarification and browser sign-in cards appear in that originating
conversation while their exact `waitRunId` resumes the isolated worker. The
existing authenticated WebSocket transports publish those committed messages.
No worker UI poller, agent identity service or second task queue is introduced.

## One execution mechanism

`runAgenticLoop` owns task execution and ToolCatalog owns operation selection.
`delegate` is a one-turn adapter over that core, with a private catalogue
projection and `RunInference.runWorker`. `spawn_subtask` uses the existing
AgentDelegation dispatcher, isolated thread/run and the same agentic loop.
The durable adapter has checkpoint, question, login, restart and cancellation
ownership; the disposable adapter cannot outlive its parent turn. `history_lookup`
uses the same admitted worker model for bounded extraction, rather than a general
task worker. Saved specialists retain their explicitly configured models.

The former delegate call to `runUtility` is removed. Utility-model selection
remains for identified compaction/review calls. Task workers inherit
the parent's resolved provider, route, model, effort, context strategy and policy
revision captured at admission. They cannot reread edited Agent settings and
silently change the assignment. Binding snapshots contain stable references and
epochs, never credential bytes. A changed consent/account/model binding fails
closed; no personal/local failure switches spending to cloud credits.

| Lane | Execution identity and state | Authority and limits |
| --- | --- | --- |
| Cloud/Ledger | Temporary Agent through existing delegation; immutable model assignment and independent thread/run | Existing actual tool grants, selected team, source/disclosure gates and root billing lineage |
| Personal subscription | Same saved agent; separate AgentDelegation/thread/run; captured subscription epoch and funding version | Existing personal funding gate revalidates the same principal and account on each resume; no grant cloning |
| Local model | Same saved agent; separate AgentDelegation/thread/run; captured local binding revision, host epoch and model digest | Existing owner-host consent, model inventory and policy gates; exact pin on the child Run; no host/account substitution |
| Disposable delegate | Same admitted parent route/principal; independent ToolCatalog; parent-fenced durable view and checkpoint | No independent interactive wait or task queue; interrupted effects retain unknown liability until reconciled |
| Capability worker | Same admitted parent route/principal; ToolCatalog of one capability's (or group's) operations, as many active as fit half its model's window, the rest loaded on demand; one isolated context per run, capability and group | Same nested authorization, denied set, approval refusal and root metering as `delegate`; never resumes a crashed call's loop |

Nested task workers are disabled by capability projection and dispatch guards.
Capability ids restrict discovery, never permission. A model can ask for several
capabilities and return `needs_capability` when another block is needed. Parent
scope expansion uses `spawn_subtask` with its existing `assignmentId` and the exact
requested capability ids. The same checkpoint, model and permitted browser
session resume; task and authorization remain unchanged. Connector
selection never keyword-matches the request or creates an extra router inference.

### Capability workers

`capability_use` (`worker/src/run/capability-worker.ts`) hands one task to a
worker that holds every operation of one capability, or of one of its groups,
so the main agent never loads that group's schemas and receives only the
result and the same evidence receipt `delegate` returns. It is `delegate`'s
loop (`runInlineWorkerLoop`) over a catalog built from the run's own catalogue
members, filtered to that capability and group. Its room for schemas is half
its model's real context window (`capabilityWorkerSchemaRoom`); a group that
fits is made active whole and the prompt says so. A larger group is never
refused: the worker starts with its context tool and as many of the group's
operations as fit, in order, and its prompt tells it to load any other with
`tool_catalog` when it needs it, which releases the least recently used to make
room. The system prompt carries the capability brief,
the group brief, the capability's guides (bounded; the rest stay openable) and
the sub-agent rules. It runs on the parent's `RunInference.runWorker`, so the
lane, model, effort and local pin are the parent's. Selecting a group records
its connector's disclosure sources as a group load does.

The worker is kept for the run. Its isolated context is keyed
`capability:<capabilityId>:<groupId|->` rather than by the outer tool call, and
its durable working view holds the transcript: a later call for the same group
appends one task turn to exactly the messages the previous call ended with, so
a local model reuses the prefix and the worker keeps what it learned. Calls on
one worker run one at a time. Each call meters only its own spend under
`CAPABILITY_WORKER_BUDGET` (`DELEGATE_BUDGET` with its advisory token envelope
widened by a typical group's schemas per iteration) and counts against the run's sub-agent
allowance. After a crash the next call continues from the durable view; the
crashed call's own loop is never resumed. `capability_use` is in
`INLINE_WORKER_DENIED_TOOL_IDS`, so no inline or task worker can start one, and
it is always active in a main agent's catalog beside `tool_catalog`. It adds no
roster entry, Sub-agents node, setting or realtime event.

## Purpose descriptors and evidence

`CapabilityPurposeDescriptor` is the common connector/program contract: versioned
outcomes, objects/actions, entry reads, limits and representative compositions.
Maintainers validate shipped metadata against its operation catalogue revision.
Installation refresh prepares a factual candidate for an imported connector
missing metadata. Unvalidated, absent or stale metadata renders a bounded list
of the actual permitted operation descriptions. Each authorised installation
and each local machine/program remain distinct executable targets. Descriptions
are labelled catalogue data and grant nothing. The scoped capability directory
lives outside the gateway schema; guides and schemas remain bounded/paginated.

`AgentDelegation.workerAssignment` is the admitted task/configuration snapshot.
`worker_report` writes a compact `workerResult` with `complete`, `partial`,
`blocked`, `waiting` or `needs_capability`, summary and exact scoped evidence ids.
The platform checks receipts and attaches run/assignment/model provenance and
ledger usage, aggregated by exact billing route and currency across the assignment's
physical runs when returned. The
model cannot supply those usage facts. Missing reports are partial rather than a
fabricated successful outcome. Large traces remain in the existing
access-controlled run/tool/artifact evidence stores and are not injected into the
parent's result. A receipt confirms the recorded operation; browser/form acceptance
must independently check the actual persisted fields.

The physical worker prompt supplies its exact own-run citation and the required
`worker_report.evidence` array. Successful tool results expose their persisted
`ToolCall.id` after recording, separately from the provider call id that pairs
the transcript. Reports accept only successful ended calls from that physical
run; invalid references return the current-run citation and correction guidance.
This is an agent-facing evidence doorway, not a new member telemetry surface.
The existing run citation remains valid for a research trace or answer and does
not certify an external effect.

Completion review keeps strict JSON validation and one protocol repair. Both
prompts state the exact boolean keys and the 800-character reason limit. Before
discarding malformed output, the worker records only fixed schema issue paths
and codes and passes those diagnostics to the repair. Model-written unknown
keys, values and raw reasoning never enter those diagnostics; valid JSON with
the wrong schema still fails closed after the second attempt.

Compact receipts carry at most sixteen archive hints. `context_view` can page an
`evidence_directory` inside that returned assignment, then read exact bounded
ranges through `evidence`. Earlier originals remain reachable after many tool
exchanges. Durable reads bind the original requester, selected team, coordinator,
root and the assignment's canonical physical child runs; inline reads bind the actual outer tool archive and
its server-generated context key. Every read rechecks current lineage/source
access and stored content hashes. No caller supplies an arbitrary run or key.
Physical-run queries also apply the existing live channel/team predicate before
aggregating receipts or listing archives, so an old assignment reference cannot
retain access to a run whose current channel belongs to another team.

## Delivery proof

Source contracts and fixture tests are not real-provider or deployment proof.
The delivery ledger records each tested lane and remains authoritative for the
remaining integrated budget, browser restart/login and real-model discovery
evaluations. Unknown monetary cost is unknown, never zero. Root usage includes
discovery, retries, browser charges and abandoned attempts, with per-inference
durable reservations and usage owned by the shared root service. Numeric effort
targets are advisory; only actual provider capacities and transport deadlines
constrain an individual invocation.

Connector purpose metadata is maintained through the existing connector catalogue
create/update API, under its existing ownership and review gates. This is an
intentional machine-facing field: the owning surface remains the connector
catalogue and the person-facing discovery directory uses the descriptor. A
maintainer supplies the exact catalogue revision and marks reviewed metadata
validated; discovery discards it when the live operation revision differs. The
connection probe may populate only factual candidate metadata. Neither candidate
nor validated metadata changes permissions or chooses task relevance.

Local inference exposes its backend's thinking switch, rather than cloud effort
levels or an application temperature override. The snapshot retains the selected
agent effort, maps any enabled effort to thinking, and records temperature null
for that lane. Silent task execution suppresses visible streaming only; it keeps
the same thinking setting. Unsupported backend settings are not claimed as
provider-enforced settings.

All approval, card, access and checkpoint continuations share
`packages/team-admin/src/run-resume-core.ts`. API callers and worker capability
extension use that same checkpoint claim and live browser transfer; there is no
API-only implementation or second worker resumer. The shared core carries exact
subscription/local pins, admitted context strategy/revision and the root technical
allowance to the continuation. A Goal waiting on the exact helper dependency may
resume its coordinator for an awaiting-input `needs_capability` receipt; this
receipt never completes the Goal or expands authorization.
Goal Resume claims completed helper runs only when they retain an unconsumed
`paused` checkpoint and the exact root binding. It uses the same source disclosure
gate and continuation core; question, approval and login waits remain parked.
The previous receipt is retained in the continuation event before clearing the
active assignment receipt for the next physical run.

Main, utility and task-worker inference reserve from the same admitted root
technical allowance. Each utility ledger write carries an explicit `utility`,
`reviewer` or `follow_up_review` purpose so authorized auxiliary routes can be
checked against their admitted route without treating them as task workers.
The separate finite Jev evaluation protocol also admits exact protected context
and validates sources before reserving input and its complete finite-choice
response. Visual requirements are unsupported by this finite-state protocol and
are left to the existing generative judge without reservation or trimming.
Physical response usage settles that same root through a per-call
callback; missing usage or an interrupted request retains unknown liability.
Inline worker tool dispatch reserves there before effects.
Disposable task and history adapters receive an isolated canonical context
controller keyed by the outer tool call, with its own durable view and crash state.
The child keeps exact task/query bytes and the inherited protected assignment;
production refuses dispatch when that controller/key is unavailable. It never
overwrites the parent's working view or starts a second context engine.
Missing root admission fails before provider dispatch; it is never an unbounded
fallback. Customer credits remain under UOA and the existing billing meter.
Multimodal calls reserve the verified exact model context capacity as conservative
input liability. Unknown capacity, or utility images without that utility model's
capacity, fail before dispatch; encoded image bytes never substitute for a bound.
Confirmed technical usage counts uncached input, cache reads, cache writes and
output exactly once; cached usage is not refunded as unused input liability.
Inline tool effects reserve active time before dispatch and settle elapsed effect
time through that same root ledger. A deadline or thrown external effect keeps
unknown liability, which is metering and never fences further spending. The
deadline bounds waiting;
connectors without an abort interface cannot promise cancellation of an already
dispatched external effect. No late result is treated as a confirmed receipt.
The main and inline paths use one `runRootBudgetedTool` boundary and one
settlement rule: a failed builtin with no effect outside Nessie (`context_view`,
the tool catalog, a read) spent one known call and its measured time and settles
`confirmed`; an MCP tool, a computer's program or an effectful builtin that throws
settles `unknown` (`toolCallNeedsEffectRecord`). Inline workers tell the boundary
which calls leave Nessie through `wrapToolCall`. MCP dispatch
receives its abort signal and executor commands its expiry. For an admitted root,
delegation accounting no longer recomputes weighted token, call, tool or wall-time
thresholds from ledger rows. Captured numeric targets are advisory, including historical finite roots; resuming
them still requires a recovered baseline rather than a fabricated zero balance.
OutcomeJob cost estimates are planning guidance, never a technical dispatch refusal.

The agent Activity page links to the existing Sub-agents job view. Its shared
assignment rows show generic tasks and their receipt state, including partial
and needs_capability. Same-principal tasks do not create an agent node or a
self-edge; their exact run opens through the existing Run details dialog. The
coordinator node keeps its own status and run when a same-principal child changes.
The authenticated activity socket invalidates entitled job snapshots on run changes;
the old five-second job poller is removed.

Failed physical provider requests retain their original invocation in the same
idempotent ledger before the error leaves the inference boundary. Unknown usage
remains unknown, and the root reservation retains its liability. Such failures
follow their error classification like any provider error: a transient one is
retried, a refusal reaches failed-run handling. No answer-shaped synthetic error
starts completion review or hides the primary diagnostic.
Primary error text and ledger diagnostic text use the existing secret redactor
and bounded message size; credentials and full provider bodies are not logged.

A configured named specialist or authorized outcome Delivery Manager may admit its first generic helper within the
existing root, depth, fanout and authority limits. This is the same generic
assignment engine at the specialist's actual delegation depth, with its resolved
model snapshot. Delivery Manager admission reuses the current outcome job lead
authority; Designer assignments remain restricted. A generic assignment never spawns generic grandchildren; reduced
Personal Assistant presence scope and current binding revocation still apply.

The same named coordinator may extend its parked helper’s requested discovery
capabilities through the existing checkpoint continuation. Its immutable task,
model, principal and delegation root remain pinned; generic workers cannot extend
other workers. Private helpers use an isolated thread in their coordinator’s
existing channel, preserving that channel’s visibility and access gates.

Inline helper adapters preserve the server-populated scoped evidence receipt
through the canonical outer tool result. Nested builtins receive the combined
child cancellation signal and root tool deadline; an aborted signal refuses
dispatch. Passing a signal does not claim cancellation of a completed external
effect or make an uncooperative handler cancellable.

A private generic helper may run only in its persisted assignment’s isolated
thread in the supervising parent’s current private channel. Before provider work,
placement rechecks the exact physical target, root/depth, selected team, parent
return thread and current delegation authorization. A moved target or changed
audience refuses admission; ordinary private home and trigger placement remain
unchanged.

Canonical helper fan-in claims the existing parent checkpoint in the same
transaction that creates its continuation, marks returned assignments delivered,
and queues the successor. A normal completed turn need not have a checkpoint:
the existing Goal/root locks and sole physical continuation claim serialize
that return, without creating a synthetic checkpoint. Lock order remains Goal,
delegation root, then checkpoint; a consumed checkpoint refuses another return. Continuations use the
shared persisted model/context/root projection, with no credential grant copy.

Bounded document map/reduce analysis uses the metered utility inference path and saved section notes, not a second worker scheduler. Builtin tools share one low-cost helper (`RunInference.lowCostHelper`, `BuiltinToolRuntimeContext.lowCostHelper`): the Low tier of the run's team on the organisation's models, the run's own model on a person's own lane, JSON output, admitted through the run's provider context and recorded in its invocation sink. Each call names its work, written to the invocation metadata as `work`: `document-research` for document analysis, `app-vetting` for `app_search`'s check of unreviewed listings ([Apps](app-store.md)). Nothing reads the label to decide behaviour. Generic task workers retain the parent model snapshot and existing continuation rules. See [document extraction](document-extraction.md).
