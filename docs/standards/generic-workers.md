# Generic task workers

Work conversation owns assignment; durable entry `spawn_subtask`; doorways: activity view + invocation/run detail. Clarification/login cards land in originating conversation; exact `waitRunId` resumes isolated worker via existing authenticated WebSockets (no poller, identity service, or 2nd queue).

## One execution mechanism

- `runAgenticLoop` executes; `ToolCatalog` selects ops. `delegate`: 1-turn adapter (private catalogue, `RunInference.runWorker`). `spawn_subtask`: `AgentDelegation` dispatcher, isolated thread/run, same loop (durable checkpoint/question/login/restart/cancel; disposable dies w/ parent turn). `history_lookup`: admitted worker model, bounded extraction. Saved specialists keep configured models.
- Former `delegate`→`runUtility` removed (utility kept for compaction/review). Workers inherit admitted parent provider/route/model/effort/context strategy/policy revision (no rereading edited Agent settings). Snapshots hold refs+epochs, never credential bytes. Changed consent/account/model binding fails closed; no personal/local→cloud fallback.

| Lane | Identity / state | Authority / limits |
| --- | --- | --- |
| Cloud/Ledger | Temp Agent via delegation; immutable model, own thread/run | Actual tool grants, team, disclosure gates, root billing lineage |
| Personal subscription | Saved agent; separate `AgentDelegation`/thread/run; subscription epoch + funding version | Revalidates principal/account per resume; no grant cloning |
| Local model | Saved agent; separate `AgentDelegation`/thread/run; local binding rev, host epoch, model digest | Owner-host consent, inventory, policy; exact pin on child Run; no swap |
| Disposable delegate | Parent route/principal; own `ToolCatalog`; parent-fenced durable view+checkpoint | No interactive wait/queue; interrupted effects keep unknown liability |
| Capability worker | Parent route/principal; `ToolCatalog` of 1 capability/group (active fit ½ model window, rest on demand); 1 context per run/capability/group | Same nested auth, denied set, approval refusal, root metering as `delegate`; never resumes crashed loop |

- Nested task workers disabled (projection+dispatch guards). Capability IDs restrict discovery only (never permission); model may return `needs_capability`. Parent expands via `spawn_subtask` w/ existing `assignmentId`+exact capability IDs (same checkpoint/model/browser session resume; task/auth unchanged). No keyword matching/router inference.

### Capability workers

Inline workers see only the builtins they can use without the main turn's live requester,
identity or project grants. A shared project lead reads its delegated ticket evidence
directly. A Personal Assistant retains eligible ordinary tools. Dispatch still checks
each operation. A group with no eligible operations returns before inference.

- `capability_use` (`worker/src/run/capability-worker.ts`): `runInlineWorkerLoop` over run catalog filtered to 1 capability/group. Schema room = ½ model context window (`capabilityWorkerSchemaRoom`): fitting group loads whole (prompt notes it); larger loads context tool + fitting prefix, prompting `tool_catalog` (LRU eviction). Prompt: capability brief, group brief, bounded guides, sub-agent rules. Runs on parent `RunInference.runWorker`; group load records connector disclosure sources.
- Keyed `capability:<capabilityId>:<groupId|->` (run-scoped; durable working view appends 1 task turn for local prefix reuse; serialized per worker). Budget: `CAPABILITY_WORKER_BUDGET` (`DELEGATE_BUDGET` w/ advisory token envelope widened by typical group schemas/iter); counts against sub-agent allowance. Post-crash next call resumes durable view (never crashed loop). In `INLINE_WORKER_DENIED_TOOL_IDS`; always active beside `tool_catalog`. No roster entry, Sub-agents node, setting, or realtime event.

## Purpose descriptors and evidence

- `CapabilityPurposeDescriptor`: versioned outcomes, objects/actions, entry reads, limits, compositions. Validated vs op catalogue rev (refresh writes factual candidate for imported connectors missing metadata; unvalidated/absent/stale→bounded permitted op list). Each authorized install + local machine/program = distinct target. Catalogue data only (grants nothing); scoped directory outside gateway schema; guides/schemas bounded/paginated.
- `AgentDelegation.workerAssignment` = admitted snapshot. `worker_report` writes compact `workerResult` (`complete`, `partial`, `blocked`, `waiting`, `needs_capability`), summary, exact scoped evidence IDs. Platform verifies receipts, attaches run/assignment/model provenance + ledger usage (by billing route+currency across physical runs; model cannot supply). Missing report = `partial`. Traces stay in evidence stores; browser/form acceptance must check persisted fields.
- Worker prompt supplies own-run citation + required `worker_report.evidence`. Successful tool results expose persisted `ToolCall.id` (separate from provider call ID). Reports accept only successful ended calls from that physical run (invalid refs return citation+correction). Agent-facing only; run citation != external effect proof.
- Completion review: strict JSON + 1 protocol repair; prompts state exact boolean keys + 800-char reason limit. Malformed output logs fixed schema issue paths/codes only (never unknown keys/values/raw reasoning) for repair; wrong schema after attempt 2 fails closed.
- Compact receipts: <=16 archive hints. `context_view` pages `evidence_directory` within returned assignment, reads bounded `evidence`. Durable reads bind requester, team, coordinator, root, canonical physical child runs; inline binds outer tool archive + server context key. Every read rechecks lineage/source access + hashes + live channel/team predicate before aggregating/listing (no caller-supplied run/key).

## Delivery proof

- Source/fixture tests != real-provider/deployment proof; delivery ledger authoritative. Unknown cost = unknown (never 0). Root usage covers discovery, retries, browser charges, abandoned attempts. Numeric effort targets advisory; only provider capacities/transport deadlines constrain calls.
- Purpose metadata via connector catalogue create/update API (exact catalogue rev + validated; discarded on rev mismatch; probe = factual candidate only; never alters perms/relevance).
- Local inference: backend thinking switch (no cloud effort/temp override); snapshot keeps selected effort, maps enabled→thinking, `temperature: null`; silent exec suppresses streaming only.
- Continuation core: `packages/team-admin/src/run-resume-core.ts` (approvals, cards, access, checkpoint, capability extension; shared checkpoint claim, live browser transfer, pins, context strategy/rev, root allowance). Goal waiting on helper may resume coordinator on awaiting-input `needs_capability` (never completes Goal/expands auth). Goal Resume claims completed helpers only w/ unconsumed `paused` checkpoint + exact root binding (same disclosure gate; question/approval/login waits stay parked); saves prior receipt in continuation event before clearing active assignment receipt.
- Shared root technical allowance: main, utility (`utility`, `reviewer`, `follow_up_review` purpose tags), task-worker inference. Finite Jev eval admits protected context + validates sources pre-reservation (visual→generative judge w/o reservation/trim). Per-call callback settles usage (missing/interrupted = unknown).
- Inline task/history adapters: isolated canonical context controller keyed by outer tool call (own durable view/crash state, exact bytes, inherited assignment; prod refuses if missing; never overwrites parent view). Missing root admission fails pre-dispatch; credits stay under UOA/billing meter.
- Multimodal reserves verified exact model context capacity (unknown or utility images w/o capacity fails pre-dispatch; bytes never substitute). Confirmed usage counts uncached input, cache reads/writes, output once (no refund of cached input).
- Tool boundary `runRootBudgetedTool` (inline tags external via `wrapToolCall`): reserves active time pre-dispatch, settles elapsed. Failed non-external builtin (`context_view`, catalog, read)→`confirmed`; throwing MCP/computer program/effectful builtin→`unknown` (`toolCallNeedsEffectRecord`). Unknown liability = metering (never fences spending). MCP gets abort signal; executor gets expiry; deadline bounds waiting (no cancel promise for unabortable effects; late result != receipt).
- Admitted root: delegation stops recomputing weighted token/call/tool/wall-time thresholds from ledger rows (numeric targets advisory, incl. historical finite roots needing recovered baseline not 0). `OutcomeJob` cost estimates = planning only.
- Activity links to Sub-agents job view (generic tasks + receipt state incl. `partial`/`needs_capability`; same-principal tasks add no agent node/self-edge, open Run details; coordinator keeps own status/run). Activity WS invalidates snapshots (5 s poller removed).
- Failed physical provider call logs original invocation in idempotent ledger pre-throw (unknown usage/liability kept); transient retried, refusal→failed-run handling; no answer-shaped synthetic error starts completion review or hides primary diagnostic. Secret redactor + bounded size applied.
- Named specialist or authorized outcome Delivery Manager may admit first generic helper (root/depth/fanout/authority limits; actual depth + resolved model snapshot; Designer restricted). No generic grandchildren; reduced PA presence scope + revocation apply. Coordinator may extend parked helper's discovery caps via checkpoint continuation (task/model/principal/root pinned; generic workers cannot extend others). Private helpers run in isolated thread in coordinator's current private channel (pre-provider recheck: target, root/depth, team, parent return thread, delegation auth; moved target/changed audience refuses).
- Fan-in claims parent checkpoint in same txn creating continuation, marking assignments delivered, queuing successor (normal turn needs no synthetic checkpoint; Goal/root locks + sole physical continuation claim serialize). Lock order: Goal → delegation root → checkpoint (consumed refuses duplicate).
- Doc map/reduce uses metered utility path + saved section notes. Builtins share `RunInference.lowCostHelper`/`BuiltinToolRuntimeContext.lowCostHelper` (team Low tier on org models, run's model on personal lane, JSON output, metadata `work`: `document-research`, `app-vetting` for `app_search` [Apps](app-store.md)). See [document extraction](document-extraction.md).
