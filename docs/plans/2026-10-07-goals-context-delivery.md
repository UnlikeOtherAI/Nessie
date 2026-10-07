# Goals and context delivery evidence

This record tracks implementation of the [reviewed plan](2026-10-07-goals-context-and-learning.md).
It distinguishes source inspection, automated checks, live model evaluation and
deployment. An unchecked item is not a completed capability.

## Frozen baseline

The pre-change Nessie source is `ed9d69b23797a889c2b2800fc1b542bae837857f`.
Its worker pins deep.agent `9a746c62674ebd429658f7d5873fab714634e098`.
The shared-core implementation starts from deep.agent
`5b96cfa4236dd07c27f9f2dc653434ab6eb6518a`. The reviewed plan and its
corrections are frozen at Nessie `7a91373235ee6278a1d38d9f9a7bd4d937441332`.

The old-to-new deep.agent dependency diff spans 47 files. Nessie's only direct
runtime import of `@deep/agent` is its compaction adapter. Therefore the shared
library's newer window arithmetic, tool-set helper and learning helpers do not
automatically change Nessie's runner. The concrete compatibility change is
`CompactionSlice.kept`: the legacy-note adapter constructs that object and must
be updated. The adopted pin must be verified through a clean external Git
consumer, then through Nessie's actual dependency graph.

The newer package also pulled the private Remember SDK solely through a memory
re-export, although Nessie imports no such client. Nessie's CI credential grants
read access only to deep.agent. The integration removes that service dependency
and documents direct canonical SDK imports for products that use Remember.
No client implementation was copied and no credential scope was broadened.
Source searches found no affected client imports in Nessie, DeepSignal,
DeepFinance, DeepTest or SalesNerd. This is still a public export removal for
other consumers; the migration is recorded in deep.agent's `docs/memory.md`.

Nessie's `context-window.ts` retains its existing thresholds. The shared compactor
now accepts Nessie's atomic message grouping and estimator through its existing
entry point, including tool/result/image groups. Consumer emergency trimming and
resume still require product proof; a passing shared-core test is not proof of
protected assignment retention in a resumed Nessie run.

## Provider and cache audit

These are verified source capabilities at the frozen Nessie revision, not measured
cache-hit or billing results.

| Route | Existing protocol/cache plumbing | Required comparison |
| --- | --- | --- |
| OpenAI, DeepSeek, OpenAI-compatible | Chat wire format; `prompt_cache_key`; reported cached/uncached usage splitting | Capture actual schema order and final serialized prefix; do not infer support solely from compatibility naming |
| Kimi | Messages protocol; optional ephemeral markers; Anthropic-style and Kimi-style cache accounting | Cold/warm requests, marker placement and changing tool schemas on the actual Kimi endpoint |
| Codex/Grok subscription | Existing subscription connectors and Responses serialization; provider usage where reported | Preserve account/model identity; count tokens/time/quota; unknown marginal money cost remains unknown |
| Local inference | Existing separate executor/local inference path | Preserve admitted model and resource binding; measure actual prefix reuse and latency on the selected backend |
| Native Claude | No registered native connector in this baseline | Optional later connector work; do not claim native deferred loading from Kimi's Messages compatibility |

Relevant source: `packages/runtime/src/inference/connectors/registry.ts`,
`prompt-cache.ts`, `connectors/openai-chat-protocol.ts`, `kimi-messages.ts`,
`kimi-anthropic-protocol.ts` and `codex-responses-protocol.ts`.
The cache-key helper sorts tool names for its routing key; it does not itself
canonicalize the serialized schemas. A stable routing key is not evidence that
the provider reused a prefix.

## Verification ledger

### Consolidation audit

The user's explicit acceptance rule is that this replaces or improves existing
behaviour rather than adding a competing implementation. These are the concrete
entry points to audit again after integration:

| Existing path | Required final ownership | Current evidence |
| --- | --- | --- |
| `delegate`, `history_lookup`, `spawn_subtask` | One agent loop; task workers inherit the resolved parent model; inline and durable adapters retain only their lifetime differences | Worker branch extends these paths; final call-site and runtime tests pending |
| Named peer/specialist delegation | Existing durable named-agent ownership and authority; shared execution/budget primitives | Must remain distinct from temporary-worker identity; regression proof pending |
| `OutcomeJob`, `AgentTicketWork`, completion follow-up and run-stop continuation | Existing owners, queue and run slots; explicit goals share one completion/control policy | Goal contracts integrated through `c9b81d8c5`; existing stop and continuation paths now route goal-bound work to the goal policy; tests pending |
| Automatic compaction, emergency trimming, checkpoint resume and Agent-managed edits | One protected manifest and source-validation boundary; policy selects working-context edits | Consumer wiring pending; an exported helper alone is insufficient |
| Tool catalogue and operation loading | Existing `ToolCatalog` remains the state owner; richer descriptions and scoped projection | No second tool-set manager permitted; final discovery proof pending |
| Root technical limits and existing delegation accounting | One technical admission boundary per invocation/tool; existing UOA billing authority | One atomic service now serves Goal and ordinary roots; concurrent-budget and final runner checks pending |

Separate utility classifiers and compactors may keep their existing specialised
model contract; task-performing helpers may not silently use that cheaper lane.
The final audit must show reachable legacy callers were migrated, not merely
that new callers invoke the new helpers.

| Capability | Evidence recorded so far | Remaining delivery proof |
| --- | --- | --- |
| Protected context manifest and atomic managed edits | Shared-core source reviewed; parent Windows lint, build, typecheck and 203 package tests passed at `b5b73fecf604efd369b47aa9aa3a40cd74085958` (194 agent, 3 memory, 6 identity; no skips) | Consumer adapter, durable restart, overflow, source revocation and image-group acceptance |
| Immutable package installation | Parent clean Windows consumer install and behavioral export smoke passed at `b5b73fecf604efd369b47aa9aa3a40cd74085958`, with fresh dependency store and Remember fetch deliberately unavailable; verifier keeps lifecycle paths short on Windows | Nessie lockfile adoption and complete product dependency checks |
| Explicit goals and bounded continuation | Implementation in progress | Persisted owner state, dispatch races, root budget reservations, ticket actor mapping and reachable controls |
| Tool descriptions and generic workers | Implementation in progress | Discovery quality, model inheritance, exact receipts, safe local/subscription execution and clarification resume |
| Advanced context strategy | Implementation in progress | All create/edit/clone/export paths, saved values, headless UI and actual model edits |
| Bounded context-policy evolution | Shared pure policy gates tested: priced comparisons use the complete bill including learning; additional cheap cached input may win; unpriced lanes use explicit token accounting | Product-owned train/dev/held-out evidence, finite proposal/evaluation spend, activation rejection and rollback |
| Whole-task quality and economics | No real-model comparison completed | Paired trials with full usage, failures and learning cost; no savings claim is supported yet |

No new capability is recorded as deployed. The plan's thirteen acceptance cases
and additional review-driven cases remain the final audit checklist. Standard
and Agent-managed comparisons must share the same upgraded dependency,
directory, worker implementation, model, route and root allowance; retain the
pre-upgrade baseline separately to expose the effect of the package change.

## Shared-core merge and live-pilot preparation

### Generic worker implementation checkpoint

The worker branch `impl/generic-workers-sol` implements outcome metadata on
the existing catalogue, bounded operation discovery, exact admitted model and
route inheritance, durable generic assignments and platform-attached receipts.
Capability identifiers constrain discovery only; existing actor, selected-team,
account, local-resource and tool authorization remain the effect boundary.
Cloud workers may use a temporary agent. Subscription and local workers use
the admitted principal, without cloning grants or switching billing routes.
The supported lane map and backend limitations are explicit in
[the generic worker standard](../standards/generic-workers.md).

Disposable `delegate` and `history_lookup` now use the same context controller
as the main loop, with an isolated durable view keyed by the outer tool call.
Commits `ba2117b71` and `e68113cdb` wire checkpoint resume, protected input
admission, the compaction invocation sink and raw result retention; the latter
keeps the returned evidence reference in the model-visible tool exchange.
`be8a7211e` adds a regression for a result larger than 40 KB, including retrieval
of its complete retained content. The isolated context and complete retained-content
regressions passed on Windows at `4684542e7`.

Headless Windows specialist-team UI verification passed at `617f94368` using
the existing mock API fixture: task/partial/capability-wait rows, exact run
details, all seven locales, revocation and desktop/mobile overflow checks.
This proves rendered fixture behavior, not a live worker or durable database
effect. The rerun passed at `2feb59ebd` with desktop 1280×1000 and phone 390×844
viewports. Its [persisted receipt](2026-10-07-goals-context-evidence/generic-workers/verification.json)
and [desktop](2026-10-07-goals-context-evidence/generic-workers/generic-worker-receipts.png)
and [phone](2026-10-07-goals-context-evidence/generic-workers/generic-worker-receipts-phone.png)
screenshots record that fixture tier. Both screenshots were visually inspected.

Windows worker build and focused database verification passed at `db9728f71`:
90 worker cases and 39 runtime catalogue/native-decision cases, with no failures
or skips. The actual queue pipeline edits the child model after admission,
checks discovery scope, creates one persisted reminder, validates platform usage
and returns the exact worker receipt to its parent. The generic login fixture
invokes canonical card suspension before checking its exact physical waiter.
Existing browser session transfer, source denial, secret-entry, cancellation,
local binding, subscription pin and canonical technical-budget fixtures passed.

Production model restoration and capability-scoped discovery hooks are present;
cloud funding admission pins the inherited route. Every utility call labels its
actual purpose before ledger writes. Native Jev decisions use the same root
reservation, protected/source admission and exact wire archive before dispatch,
then settle actual provider usage. Continuations reuse one technical/context
projection, without copying identity or credentials. Main output allowance comes
from real root/provider capacity rather than an arbitrary application ceiling.

Final receipt source changes aggregate exact route/currency usage across all
physical runs of one assignment and expose complete scoped archives through a
bounded directory. The expanded regression includes more than sixteen real tool
exchanges and an earlier physical run's archive and ledger usage. Its latest
Windows gate is pending; the earlier 90-case gate does not claim this new proof.
Live local/subscription providers, live Browserbase login, whole-task model quality
and deployment remain unverified by this worker tranche.

Deep.agent [PR 9](https://github.com/UnlikeOtherAI/deep.agent/pull/9) merged as
`da9a2cb7df3fc92cc000d5cfdaa9d90e4111405b`. The tested dependency revision is
its immutable ancestor `b5b73fecf604efd369b47aa9aa3a40cd74085958`. The final
Windows restricted consumer used a fresh dependency store with Remember
unavailable, imported the package, and exercised the context exports.

A read-only model-list request with the existing Kimix credential succeeded on
7 October: `k3`, `k3-256k`, `kimi-for-coding`, and `kimi-for-coding-highspeed`.
The [official model configuration](https://www.kimi.com/code/docs/en/kimi-code/models.html)
identifies K3 and K2.8 Preview as distinct models. Availability is preparation,
not a completed live trial or a billing claim. No live evaluation was launched
at this checkpoint. Use the actual Nessie runner and frozen resettable fixtures;
report subscription usage separately from priced API cost.
