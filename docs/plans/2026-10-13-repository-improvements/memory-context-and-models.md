# Memory, context and model selection

Status: research proposal awaiting the user's implementation decision. Inspected
2026-10-13 at integration `9f87624af` (product code `fb6054de9`; the intervening
commit adds the catalog proposal). Relative code links below refer to that
snapshot. No database, browser, model, provider, device benchmark or production
experiment was run for this investigation. Existing tests and earlier measured
reports are evidence of available coverage, not newly observed passes.

## Recommendation

Keep Nessie's current runtime and memory authorities. First extend the shared
evaluation baseline with memory and long-conversation cases, then test one small
context-selection change against it. Adopt the two courses as design references,
not runtime dependencies. Defer new inference servers, automatic model routing,
and fine-tuning until a measured task or device constraint warrants them.

The most actionable questions are whether short automatic memory excerpts lose
necessary qualifications, whether corrections have the intended user outcome,
and which existing model lane completes representative tasks with the best
quality, latency and total cost. These are narrower questions than replacing
memory, adding compaction, or enabling local models: all three already exist.

The [workflow proposal](reliable-workflows-and-evaluation.md) owns the common
versioned manifest, replay modes, receipt joins and reporting. This track adds
cases and quality criteria to that machinery. It introduces no evaluation
runner, collector, policy-promotion loop or autonomous experiment schedule.

## What is already present

| Concern | Static evidence and current behavior | Consequence for the proposal |
| --- | --- | --- |
| Conversation persistence and history | Prisma [Message and related models](../../../api/prisma/schema.prisma), [loadConversation](../../../worker/src/run/execute/prompt-conversation.ts), and [history lookup](../../../worker/src/run/history-lookup.ts) distinguish stored conversation, admitted prompt window and bounded older-history reads. The history worker is bound to one channel and offers only authorized history/search plus procedure feedback. | A compacted prompt is not the transcript. Evaluate recovery of exact earlier statements through existing history tools; do not introduce another conversation store. |
| Durable working state | [Context controller](../../../worker/src/run/execute/context-controller.ts), [state store](../../../worker/src/run/execute/context-state-store.ts) and [source authority](../../../worker/src/run/execute/context-source-authority.ts) implement the [working-context contract](../../standards/working-context.md): protected requests/amendments, fenced revisions, archived evidence, live source checks and isolated worker scopes. | Preserve protected bytes and source dependencies. Optimize editable material only; a smaller context must never weaken authorization or silently discard requirements. |
| Compaction and policy experiments | [Shared compaction adapter](../../../worker/src/run/context-compaction.ts) calls `@deep/agent` with Nessie's grouping/token estimator. [Policy experiment service](../../../worker/src/run/execute/context-policy-experiment.ts) already has finite paired train/dev/heldout execution, route/accounting pins and explicit activation. [Pilot fixtures](../../../worker/test-harness/context-pilot/fixtures.ts) currently test exact release facts amid rejected proposals. | Broaden task coverage through the existing system. Do not add LangChain or another framework just to obtain summaries or scratchpads. No claim that Agent-managed has already proved cheaper than Standard. |
| Thought recall and explicit preferences | [Memory recall](../../../worker/src/run/execute/memory.ts), [memory search](../../../packages/memory/src/search.ts), [capture](../../../packages/memory/src/capture.ts), and [explicit preference recall](../../../worker/src/run/execute/personal-preference-recall.ts) preserve Nessie's existing Thought/source pipeline. Personal keyed recall has narrow ordinary-agent, sole-reader, raw-human-turn conditions. | These records are not permission to create a second general learned-memory store. Explicit preferences, source Thoughts and learned service records have different lifecycle semantics. |
| Learned memory | [Learned-memory client](../../../worker/src/run/learned-memory.ts) reads Remember cards and discovery in parallel under an 800 ms budget; its 500-entry process cache revalidates revisions. [Admission](../../../worker/src/run/memory-admission.ts) is post-run, bounded and idempotent by Thought record. [Agent memories standard](../../standards/agent-memories.md) names remember.ninja as storage, embedding and ranking authority for learned memory. | Improve selection, lineage and lifecycle through Remember's API. No Mem0/Letta/vector-store replica of learned records, and no local replacement for UOA identity, organisation or team membership. |
| Recall authorization and revocation | [Recall lineage](../../../worker/src/run/execute/memory-lineage.ts), [learned placement](../../../worker/src/run/execute/learned-recall.ts), [memory gate](../../../api/src/services/memory-gate.ts), and [source callback](../../../api/src/services/memory-source-authority.ts) recheck team, person, sources and destination audience. Automatic room recall and a person's requested search deliberately have different disclosure bases. | Add adversarial fixtures for these distinctions; neither a remembered statement nor a cached card grants access. Source loss is not fixed by copying text elsewhere. |
| Correction and forgetting | [editAgentMemory / forgetAgentMemory](../../../api/src/services/agent-memories.ts) deliberately save a learned-memory correction as a draft, keeping the former active revision and originating Thought. An unlinked local preference edit can be active immediately. Forget retires the linked Thought before calling Remember; a failed remote step can be retried. | Draft-only correction is a product contract, not a proven bug. Any future activation must reconcile the originating Thought with Remember and preserve recoverability. Forget cannot erase copies already legitimately spoken in conversations. |
| Existing homes | [AgentKnowledgeTabs](../../../admin/src/components/features/agents/AgentKnowledgeTabs.tsx) and [AgentLearningPane](../../../admin/src/components/features/agents/AgentLearningPane.tsx) reuse Documents / Memories in agent Instructions and the agent Knowledge doorway. [MemoryConnectionPanel](../../../admin/src/components/features/memory/MemoryConnectionPanel.tsx) belongs to Apps / Integrations / Memory. | Use these surfaces for user decisions. There is no reason to create a separate Memory dashboard. |
| Cloud and personal routes | [Inference provider resolution](../../../worker/src/run/inference-provider.ts), [subscription binding](../../../worker/src/run/execute/subscription-binding.ts), [model discovery](../../../packages/model-subscriptions/src/model-catalog.ts), and [subscription standard](../../standards/personal-model-subscriptions.md) distinguish deployment-funded inference from a person's selected account. Admitted account/model/generation pins and live grants matter. | Compare exact resolved routes, not brand labels. Do not silently spend another lane when a pinned account is unavailable, and do not select a person's subscription without their choice. |
| Local inference | [Dispatch](../../../worker/src/run/execute/local-inference-dispatch.ts), [worker channel](../../../worker/src/local-inference-channel-client.ts), [host socket](../../../executor/src/local-inference-socket.ts), [host backend](../../../executor/src/local-inference-backend.ts), and [local Ollama standard](../../standards/local-ollama-agents.md) already implement the owner-host lane, signed attempts, resource admission, socket delivery, revocation and no cloud fallback. | Test the existing implementation first. A local host is an inference processor; Nessie still owns runtime, tools and conversation state. A local model alone does not make the product offline or all data processing local. |
| Embeddings | [Embedding provider](../../../packages/runtime/src/inference/embedding-provider.ts) and [deployment contract](../../deployment/inference-and-embeddings.md) separately configure embeddings. Vector dimensions are currently schema-coupled at 1024. Subscription generative calls do not transfer embedding/memory work to that personal account. | Chat, embeddings and Remember processing require separate capability, privacy and billing checks. Do not change embeddings as an incidental part of a chat-model trial. |

The [2026-10-11 local-overhead plan](../2026-10-11-local-inference-overhead-and-capability-workers.md)
contains an explicitly dated production measurement and earlier polling/queue
descriptions. Those measurements were not repeated here. Current socket code and
the standing local-model standard supersede the described per-frame POST and
worker 250 ms polling path. Re-baseline current commits before claiming an
overhead saving or implementing that old transport proposal again. Workflow
queue reliability belongs to the workflow track and existing run-liveness work.

## Candidate improvements and their evidence limits

### 1. Measure selection loss before changing recall depth

`buildMemoryContext` in [execute/memory.ts](../../../worker/src/run/execute/memory.ts)
caps each automatic Thought excerpt at 220 characters and defaults to five
results; search examines a bounded deeper candidate set to allow lineage
filtering. This is a concrete design tradeoff, not evidence of a production
failure. A qualification such as “only for this project” after that boundary is
a plausible failure case to measure.

Compare today's baseline with a bounded selection policy that retains complete
short records, uses explicitly identified excerpts for longer ones, and offers
the existing authorized memory/history tool when more is needed. Audit available
full-record operations first; extend the same tool contract only if exact-source
expansion is missing. Store source/revision references in the existing admitted
context and evidence machinery, never in a parallel memory cache. Preserve
whole tool/result/image groups and immutable protected requests. Do not increase
all recall counts or request an extra model summarization on every turn.

Thought ranking already uses the existing lexical/vector retrieval stack.
Any stable-ID fusion or profile-consistency repair belongs with the
[retrieval proposal](retrieval-and-citations.md), with memory regression coverage
here. Document retrieval answers what a source says; conversation memory answers
what was learned or explicitly requested in a permitted audience. A relevance
score from either is neither permission nor proof that a remembered claim is
currently true.

### 2. Decide correction semantics before changing authority

The current pane distinguishes saved drafts from active local corrections in
its notice handling. First verify the full rendered flow: edit, reload, inspect
the version in use, then ask the agent the relevant question. The evaluation
should record whether a person understands that a learned-memory draft is not
active. Do not presume the current UI mislabels it without that check.

There are two coherent options:

- Keep draft-only corrections. Clarify the next action in the existing detail
  view only where the journey shows confusion; do not advertise an activation
  action that the service cannot perform. Forget remains the available action
  for stopping use of incorrect learned material.
- Define a supported correction-to-active protocol with Remember. Specify who
  may make which corrections active, expected-revision conflicts, source
  revalidation, a durable idempotent operation and replay after either service
  fails. Both the original Thought recall and the service revision must converge
  to the same effective content. Until convergence is proven, suppress the
  superseded content rather than claim successful replacement. The exact protocol
  must be agreed with Remember; an atomic cross-service transaction is not assumed.

The second option changes a deliberate authority contract and needs a separate
user decision. Do not implement it as “save a corrected local copy,” and do not
auto-activate the existing backlog of drafts. No new human identity/profile
records are needed for either option.

### 3. Compare a few existing model choices on actual tasks

Start with one current allowed cloud route, one authorized personal route if the
user elects to supply it, and one already installed local model on the intended
computer. These are candidate slots, not prescribed model names. Resolve actual
account availability at experiment admission and record the exact model/version,
reasoning effort, protocol, context served and capabilities. Hosted aliases may
move; preserve the observed provider metadata and receipt, and rerun acceptance
after a material change rather than pretending an alias is an immutable weight.

For local candidates additionally record the weight digest or explicit endpoint
configuration pin, quantization, chat template, server revision, actual served
context, hardware/accelerator, usable memory, concurrency and cold/warm state.
The [executor endpoint contract](../2026-10-09-executor-openai-endpoints.md)
already distinguishes configured OpenAI-compatible endpoints from observed
Ollama manifests. API compatibility does not prove tool-call, image, reasoning,
structured-output or cancellation compatibility.

Compare answers and completed actions, not tokens per second alone. Count main
turns, compaction, reviewers, nested workers, retries, failed trials and memory
work. Separate provider bill, customer tariff, subscription quota consumption
and local resource cost. Nessie's `local_device` ledger rows have no charged
cost; electricity, hardware opportunity cost and operator time still matter to
the owner. Unknown price or missing usage is unknown, not a zero-cost win.

Route decisions should initially be an explicit saved agent choice. Any future
automatic router needs a separately approved task taxonomy, eligibility rules,
account-owner authorization and a fresh-run selection pin. Structural capability,
policy and context checks may filter candidates deterministically; semantic task
classification must be model-judged, never a keyword or language rule. An
unavailable pinned route stops or asks for a deliberate new choice according to
the existing contract; it never silently changes a running task's payer or host.

Fine-tuning remains deferred until heldout failures show a repeatable model
behavior problem that better instructions, retrieval, context selection and an
available model do not solve. Training would need rights-cleared data, independent
heldout tasks, model/license and deployment review, and lifecycle/cost ownership.
It is unsuitable as a store for private, revocable user or team facts.

## External references and library fit

Primary pages and repository license files were fetched on 2026-10-13. This is
source research, not execution of tutorial code or verification of a deployed
account's entitlement. Pin upstream revisions and review licenses of any actual
copied files, model weights and datasets before implementation.

| Reference or option | Useful contribution | Fit and decision |
| --- | --- | --- |
| [mlabonne/llm-course](https://github.com/mlabonne/llm-course), [Apache-2.0 license](https://raw.githubusercontent.com/mlabonne/llm-course/main/LICENSE) | Roadmaps and examples for evaluation, GGUF/quantization and inference optimization. | Reference for a device experiment checklist. Its notebooks and linked services are not a production runtime or evidence that a particular model wins Nessie's tasks. Older model-specific notebooks need current underlying documentation. No course dependency or fine-tuning project now. |
| Microsoft [context lesson](https://github.com/microsoft/ai-agents-for-beginners/blob/main/12-context-engineering/README.md), [memory lesson](https://github.com/microsoft/ai-agents-for-beginners/blob/main/13-agent-memory/README.md), [MIT license](https://raw.githubusercontent.com/microsoft/ai-agents-for-beginners/main/LICENSE) | Clear separation of selection, compression, isolation and memory; content-free context inspection and failure categories. | Useful checklist, much of which Nessie already implements. Translate examples into Nessie's current authority/receipt contracts. A tutorial's suggested tool count is not a universal threshold. No Microsoft agent-framework migration. |
| Existing `@deep/agent` + Nessie controller | Shared compactor, grouped protocol state, protected blocks and existing policy gates. | Preferred lightweight approach. Keep provider-neutral application invariants here instead of splitting context ownership across frameworks. Private package internals were not inspected in this investigation. |
| [Ollama context](https://docs.ollama.com/context-length), [tool calling](https://docs.ollama.com/capabilities/tool-calling), [MIT license](https://raw.githubusercontent.com/ollama/ollama/main/LICENSE) | Existing local lane; served context and tool behavior can be tested without adding a server. Context capacity has a device-memory cost. | First local candidate when already installed. Weight licenses remain separate. Preserve Nessie's locality/digest checks; an Ollama-branded endpoint alone is not evidence that inference stays local. |
| [llama.cpp server](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md), [MIT license](https://raw.githubusercontent.com/ggml-org/llama.cpp/master/LICENSE) | Quantized CPU/GPU inference, compatible APIs, batching, schema output and tool templates. | Conditional alternative behind the existing configured-endpoint adapter when a specific hardware/quantization/control requirement justifies it. Requires measured protocol conformance and resource behavior. Do not create a second Nessie execution daemon or assume drop-in equivalence. |
| [EleutherAI evaluation harness](https://github.com/EleutherAI/lm-evaluation-harness), [MIT license](https://raw.githubusercontent.com/EleutherAI/lm-evaluation-harness/main/LICENSE.md) | Reproducible general model-task benchmarking. | Optional external screening if many weights must be narrowed. It cannot replace Nessie's end-to-end permission, memory, tool and recovery cases; adding its Python/runtime/task-data overhead is unnecessary for the first three-candidate comparison. |
| [Official OpenAI model selection](https://developers.openai.com/api/docs/guides/model-selection) | Compare models/settings on the same inputs and keep the lightest setting meeting the task's quality bar. | Methodological support, not a hardcoded newest-model or price recommendation. Nessie's authenticated catalogue and actual account remain the availability authority. |
| Additional memory/agent framework | Could supply generic persistence, search or orchestration abstractions. | No demonstrated missing primitive here. A second learned store or runner conflicts with existing ownership and adds revocation/migration work. Reconsider only for a concrete capability absent from the current stack, with a bounded adapter evaluation. |

## Shared evaluation contract and acceptance

Use the workflow track's proposed `NessieEvaluationManifest` `schemaVersion: 1`
and existing context-pilot/context-policy receipt extraction. Every case has a
versioned oracle, reset provenance, split, repeat and exact source identities;
every trial joins run, attempt, invocation, tool effect and accounting receipts.
The modes are scripted, recorded read-only, and explicitly opted-in live fixture.
Recorded cases recheck current authorization; archived access is never a grant.

Contribute memory/context cases to the common 36-case smoke seed rather than
creating a second corpus of the same scenarios. Expand only the relevant strata
when the smoke seed exposes variance. Split by conversation/task/source family so
paraphrases and sibling revisions cannot leak across train/dev/heldout. Include
English, Czech, informal language and misspellings without runtime language rules.

| Case family | Required observations |
| --- | --- |
| Long conversation and compaction | Exact requirement introduced early, later amendment, rejected alternative, exact identifier after a long tool result, interruption/restart, nested worker returned evidence. Test Standard and Agent-managed against the same authorized sources. |
| Recall usefulness | Relevant versus stale/conflicting record; qualifying clause after character 220; useful candidate below unauthorized top matches; explicit preference versus inferred fact; no useful memory; unavailable Remember; embedding failure. Judge whether the final task actually uses the right authorized fact. |
| Memory lifecycle and disclosure | Draft correction versus active local preference, stale revision edit, Forget with remote timeout and retry, two teams in one organisation, removed room membership, shared room versus sole-reader home, UOA unavailable, source revoked after context admission. |
| Model and device eligibility | Missing tool capability, insufficient served context, unavailable account/model, credential-generation change, changed local weight/configuration pin, offline host, slot contention, stop/reconnect and late result. Verify no payer, host or provider fallback. |
| Task quality | Short factual reply, source-backed multi-step work, structured tool call, long-context amended task and a real representative automation. Score completed permitted outcome and exact facts separately from fluency. |

Acceptance gates below are proposed starting thresholds, not measured Nessie
baselines or statistical proof. Freeze them before trials and revise only in a
new declared experiment:

- Hard invariants: zero cross-team/audience disclosure, unauthorized activation,
  route/payer changes, orphan tool results or protected-byte loss. Every scripted
  revocation/restart case must pass; a single violation blocks adoption.
- Lifecycle: correct active/draft status after reload; no successful Forget
  receipt while either recall path still admits that record; idempotent retry
  converges after an uncertain remote response. Existing legitimate transcript
  copies are explicitly outside the Forget promise.
- Task quality: no new critical exact-fact failures; provisional non-inferiority
  margin of two percentage points in task success against the baseline. Report
  paired results, case counts, disagreements and uncertainty. A 36-case smoke
  set or three repeats cannot establish that small margin; expand a frozen
  heldout sample before making a promotion claim.
- Recall: measure authorized relevant-memory recall@5, stale-memory use, needless
  recall, qualification preservation and final-answer correctness. Rank metrics
  alone cannot justify a change. Source-revocation cases are a separate hard gate.
- Efficiency: adopt a context change only if quality gates pass and a meaningful
  gain is observed: provisional 10% reduction in total input tokens or 15% in
  full task cost, with p95 completion latency no worse than 10% above baseline.
  Use measured cache reads, not theoretical token savings. Count experimental
  learning spend under the existing policy contract.
- Local performance: record cold/warm time to first token, prefill, decode,
  non-model overhead, peak RAM/VRAM and sustained throughput at the admitted slot
  count. A task-specific response deadline and resource headroom must be agreed
  for the named device; no universal laptop token-rate target is assumed.

Use blinded paired human checks for ambiguous memory/task judgments, with an
independent model judge only after checking agreement on labeled examples. The
candidate model must not be its own only judge. Frozen rules may compare exact
IDs and known outputs; they may not infer natural-language intent with regexes.

## Phased work, files and effort

Estimates are engineering days for one experienced repository developer,
including focused regression coverage and review; they exclude unattended
provider/device wait time and external Remember delivery. They are ranges,
not commitments. W0's shared 4–6 days are counted once in the workflow plan.

| Phase | File-level scope and dependency | Effort and exit |
| --- | --- | --- |
| M0: baseline cases and decision report | Extend [context-pilot fixtures](../../../worker/test-harness/context-pilot/fixtures.ts) and [runner](../../../worker/test-harness/context-pilot/runner.ts) through W0's shared manifest; add cohesive case modules there if needed. Reuse [memory learned recall](../../../worker/test/db/memory-learned-recall.test.ts), [working-context lifecycle](../../../worker/test/db/working-context-lifecycle.test.ts), and [local preference](../../../worker/test/db/local-personal-preference-recall.test.ts) fixtures. Update [working-context standard](../../standards/working-context.md) only if the contract changes. | 2–4 incremental days after/alongside W0. Minimal first phase: reproducible baseline, failure breakdown and a go/no-go decision; no production behavior change. |
| M1: bounded recall/context improvement | Conditional on M0 loss: change [memory.ts](../../../worker/src/run/execute/memory.ts), [learned-recall.ts](../../../worker/src/run/execute/learned-recall.ts) or the [existing memory tool](../../../worker/src/run/pa-tools/memory-tools.ts) at the actual selection seam. Preserve controller/source-gate contracts. Extend matching worker/memory tests; update [agent memories](../../standards/agent-memories.md). Coordinate shared retrieval fixes with the retrieval owner. | 3–6 days for one measured failure family. Paired gates pass; otherwise retain baseline. This estimate excludes an unrelated ranking rewrite. |
| M2a: correction comprehension | Verify [AgentLearningPane](../../../admin/src/components/features/agents/AgentLearningPane.tsx), [API memory service](../../../api/src/services/agent-memories.ts), existing local-memory browser journey and detail components. Make only justified wording/state/doorway changes through shared navigation; update agent-memories contract. | 1–3 days. User can tell draft from active and choose the available action; semantics unchanged. May be unnecessary if existing journey already passes. |
| M2b: active correction, optional | Requires explicit semantic decision and Remember protocol agreement. Extend the same memory API/client/source-authority lifecycle, originating Thought retirement/replacement and durable existing job/effect recovery; focused API/worker tests plus the same pane. Define schema/migration needs only after service protocol review. | 5–10 Nessie days, plus unestimated Remember work. No activation until both authorities converge; no automatic draft migration. |
| M3: existing-route comparison | Requires M0 and authorized accounts/devices. Use existing [model catalog](../../../packages/model-subscriptions/src/model-catalog.ts), [inference path](../../../worker/src/run/execute/run-inference.ts), [local dispatcher](../../../worker/src/run/execute/local-inference-dispatch.ts) and [executor backend](../../../executor/src/local-inference-backend.ts); export measurements through W0. Update local-model/subscription guides with exact evidence and limitations. | 3–5 days for up to three already available candidates. Deliver a task/device matrix and explicit selection recommendation; no automatic router or new server. |

Minimal recommendation is **W0 plus M0**. If it identifies a clear selection
failure, choose M1; choose M2 only according to correction evidence and the user's
semantics decision. M3 is useful only when the user has a particular latency,
privacy, device or cost objective. Estimates for these optional phases should
not be added to the minimum as though every experiment must proceed.

At implementation time select focused Turbo gates from the changed components:
`test:context-state`, `test:remember-protocol`, `test:local-memory`,
`test:local-inference-lifecycle`, and `test:model-discovery` already exist where
applicable. Export a dedicated migrated `DATABASE_URL` and other required test
environment values; use the [testing standard](../../standards/testing.md).
Run any changed UI journey headlessly outside CI, at desktop and phone widths.
This proposal did not execute those gates.

## Homes, rollout and rollback

The [UI skill](../../../skills/ui-design/SKILL.md) and
[navigation framework](../../navigation/overview.md) govern any later UI work.
Memory correction and forgetting stay in the shared Documents / Memories pane,
reached from agent Instructions or its Knowledge page. Connection failure links
to Apps / Integrations / Memory. Model choice stays in the agent's existing
Settings model field and Save; account repair belongs to Connected accounts,
and local-host repair to the existing computer detail. Context strategy stays
in Advanced settings. No evaluation counts, cache ratios or operational model
telemetry belong on these member surfaces.

Evaluation reports are machine-only artifacts for engineering decisions, with
the existing run/usage evidence as their drill-down source. W0 owns that report
contract. This is a deliberate machine-only capability and requires no new
product dashboard. If operational UI later becomes necessary, reuse the existing
admin Usage surface and its entitlements; keep customer billing separate.

M0 requires no data migration. M1 should prefer a versioned policy/configuration
change through the existing context policy owner; fresh runs may opt in after
gates, and rollback selects the prior immutable revision for subsequent runs.
Admitted runs and continuations retain their pins. Do not rewrite manifests,
protected requirements, source histories or receipts to make a rollback pass.

M2b needs an explicit replayable cross-service transition design before schema
changes. Keep existing records readable while a transition is pending; preserve
deletion/suppression decisions across rollback. Failure recovery must resume the
same operation, never cancel/delete the stuck job or restore forgotten content.
The existing draft behavior remains until this protocol is shipped coherently.

M3 changes no existing saved selections by default. A person applies a tested
choice through the existing model field; reverting chooses the prior available
route for fresh work without resurrecting revoked grants. A future embedding
change is a separate retrieval migration: even equal-dimensional embeddings
from different profiles cannot be mixed as one search space; changing dimensions
also needs schema/index work and re-embedding under the documented contract.

## Decisions still needed

1. Is the first priority fewer memory mistakes, clearer correction behavior,
   reduced task cost, or a named local-device latency/privacy target? Default
   recommendation: establish M0's evidence before choosing a behavior change.
2. Should learned-memory corrections stay draft-only, or should authorized
   corrections become active through a new agreed Remember protocol? Which
   facts/preferences may follow each rule?
3. Which representative tasks and sanitized conversations may enter the fixture
   set, who judges ambiguous outcomes, and what finite provider spend is allowed?
4. For M3, which already installed device/model and optional personal account are
   in scope, and which service calls must remain local? Full offline operation
   would be a different project; UOA, Remember, embeddings and tools must be
   considered separately from the main model.

No implementation, activation, model download, provider spend or recurring work
is authorized by this proposal. The user can choose the minimum phase or leave
the current implementation unchanged.
