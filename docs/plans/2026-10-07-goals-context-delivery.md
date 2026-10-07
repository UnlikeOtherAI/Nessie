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

## Consolidated runtime ownership

| Concern | Canonical implementation and migrated callers |
| --- | --- |
| Task workers | `delegate`, `history_lookup` and durable `spawn_subtask` all execute `runAgenticLoop`, share the context controller and reserve from the admitted parent root. The inline adapters keep their bounded lifetime and conversation scope; durable workers use existing `AgentDelegation` ownership. No task worker silently takes a utility model. |
| Named specialists | Existing named-agent identity and authority remain distinct. They share delegation execution and budget primitives without being converted into temporary identities. |
| Goals | `OutcomeJob` and `AgentTicketWork` retain status, lifecycle and teardown authority. Goal continuation uses their existing Postgres queue and run slot; ordinary continuation refuses Goal-owned checkpoints. |
| Context | Standard compaction, emergency trimming, checkpoint recovery and model edits use one protected manifest, source gate, evidence archive and revision/fence boundary. Standard remains a policy choice, not the obsolete unprotected runner. |
| Tool discovery | Existing `ToolCatalog` owns operations and loaded schemas. Purpose descriptions and a capability projection improve discovery without creating grants or a second catalogue. |
| Budgets | One atomic root service admits main, task-worker, utility and native Jev calls plus effects. Existing UOA billing remains the commercial authority. Old delegation technical thresholds do not run beside admitted-root accounting. |
| Resume | Goal, card, approval, login and capability waits use the shared `run-resume-core`. User pause and unresolved dependencies remain authoritative. |
| Parent results | Platform receipts contain concise outcomes, aggregate route usage and a bounded evidence directory. Original audit/tool data stays in the canonical archive and can be retrieved by exact assignment or inline-call lineage. |

Source inspection covered the reachable old callers, not only newly exported
helpers. Separate adapters remain only where lifetime, identity, protocol or
source scope differs. Native Jev is a finite classifier protocol; it records its
actual request and usage through the shared admission/archive boundaries.
Temporary cloud identities and same-principal subscription/local assignments do
not copy user credentials, grants or UOA identities.

## Verification ledger

All builds, tests and headless browser flows recorded here ran on Windows Minis.
The Mac was used for editing, Git and orchestration only. Database checks use
isolated named databases, never the shared development database.

| Proof | Verified result | Limits |
| --- | --- | --- |
| Shared deep.agent core | Parent lint, build, typecheck and 203 tests at `b5b73fecf604efd369b47aa9aa3a40cd74085958`: 194 agent, 3 memory, 6 identity; zero skips | Shared-core contracts do not alone prove product integration |
| Restricted Git consumer | Fresh Windows dependency store; Remember fetching unavailable; exact immutable dependency installed and exports exercised | No credential scope broadening or copied SDK |
| Integrated focused suite | At `0dd63db0f`: schemas Goal 5/5, team-admin Goal 16/16 including database cases, worker Goal 23/23, task sets 19/19, generic worker 90/90, runtime discovery/native Jev 39/39; zero skips | Actual persisted queue/effect and mock HTTP transport, not live browser/provider proof |
| Context persistence | The expanded `a385611a5` collection passed 49/51 cases, zero skips: both sixty-turn cases, canonical strategy save, predecessor archives, exact revision retrieval, actual reply progress and effect replay passed | Two existing private delegated-placement regressions remain under repair; final integrated gate pending |
| Build and harness | At `0dd63db0f`: worker dependency closure 32/32, live-pilot typecheck and CI policy ratchet 16/16 passed | Final merged checks pending |
| Full worker regression | Earlier full unit collection: 2038/2042; full database collection: 623/648, one optional browser canary skipped. A correctly configured follow-up of the affected database paths passed 29/38 | Initial database run lacked the CI timezone/encryption fixture settings. Nine remaining context/delegation regressions were assigned to their existing owners; final all-green proof pending |
| Model and portable configuration | At `bf0fcc24e`: runtime model discovery 12/12 and Agent Store 199/199, zero skips | Confirms exact explicit Kimi effort and context-strategy round trips; not model-quality evidence |
| Shared inline workers | At `eeef22600`: 101/101 focused tests, zero skips; 66 build/lint tasks passed | Actual canonical adapter cancellation/deadline and retained receipts; no guarantee for an external transport that ignores cancellation |
| Durable pause and reply | At `fdb038366`: exact Continue/reply, text-only Goal Pause and live amendment cases pass in the focused Windows database gate | Exact original and meaningful working bytes survive; paused classification, source authority and budget reservations remain intact |
| Goal controls | Headless desktop 1280 and phone 390 controls; screenshots and request assertions retained | Component/API fixture, not a full authenticated Task Details journey |
| Worker results | Headless desktop 1280 and phone 390, seven locales, exact run doorway, partial/capability state, revocation and overflow checks | API fixture; actual queue/effect separately tested |
| Advanced setting | Headless desktop 1280 and phone 390: Standard/Agent-managed save/redraw, Simple/Advanced preservation, built-in/read-only refusal; no browser errors | UI fixture; separate canonical service/database save and queue-pin regression added |
| Policy evolution | Persisted frozen train/dev/heldout separation, finite trials, complete cost receipts, heldout rejection, activation CAS and rollback passed in focused suite | Synthetic transport receipts; no learned policy activated and no savings claim |
| Real-model economics | At `386a0b8b3`: two failed first Standard observations, one each on K3/K2.8; no tool output or usage ledger; unknown-liability guard stopped follow-up | No completed comparison or savings claim; original failed-invocation diagnostics must survive the canonical ledger |

Screenshots were visually inspected. Durable evidence lives in
[Goal controls](2026-10-07-goals-context-evidence/goals/verification.md),
[worker results](2026-10-07-goals-context-evidence/generic-workers/verification.json)
and [Advanced settings](../../e2e/screenshots/agent-setup/README.md).
The final source/CI revision and expanded gate results will be recorded after the
remaining checks complete.

## Acceptance map

The plan's cases are not all live-model end-to-end claims. This table names the
strongest proof and remaining limitations explicitly.

| Case | Contract proof | Remaining empirical proof |
| --- | --- | --- |
| 1 Ordinary weather stays ordinary | Goal creation is explicit; ordinary technical roots have no owner, and ordinary continuation stays on its existing path | No fifty-turn weather model trial |
| 2 Exact assignment over long work | Sixty-turn controller/database fixture, Unicode/hash checks, three maintenance boundaries, reconstructed controller and physical successor | Actual killed/restarted OS worker not simulated by the controller reload |
| 3 Question and amendment | Canonical owner revision/source checks, pending-human priority and stale continuation refusal; original revision retained | No live-model unrelated-question journey |
| 4 Pause/Stop races | Atomic root reservations, pause precedence, settlement/replay and durable helper cancellation tests | No live external effect cancellation claim where transport cannot abort |
| 5 Revocation | Current selected-team/source checks on resume, notes, evidence and returned worker lineage | Live signed-in browser account revocation not exercised |
| 6 Oversize | Both strategies reject protected overflow before model dispatch | Model-specific live context capacity remains route dependent |
| 7 Worker inheritance | Real queued worker fixture mutates child settings after admission and verifies frozen model, discovery scope, persisted effect and parent receipt; local/subscription grant tests | Real direct-versus-worker quality/cost comparison not completed |
| 8 Browser/form wait | Existing browser reattach/principal/secret-entry tests and canonical durable login/card continuation tests; parent archives bounded and retrievable | Live Browserbase login/form and OS restart not exercised |
| 9 Shared cap | Concurrent reservation, partial capacity, unknown liability, continuation pin and once-only effect accounting tests | Subscription price remains unknown, never zero |
| 10 Model-managed edits | Broad reorder/note/span, atomic tool/image groups, ranged tail retrieval and exact source checks | First live probe failed before edits; no successful model-edit proof yet |
| 11 Malicious note | Harness fixes role and source authority; malicious retained note cannot alter protected blocks or Goal ownership | Model susceptibility is not measured by deterministic enforcement tests |
| 12 Honest completion | Required dependency/evidence checks, text-result support and structural no-progress tests | No real-model long-work completion benchmark |
| 13 Heldout rejection | Database promotion revalidation rejects failed heldout work; prior policy and rollback remain available | No policy trained or promoted from real-provider outcome evidence |

## Rollout and research interpretation

Standard is the default. Agent-managed is an explicit Advanced setting; Goals
are independently explicit work assignments. Learning remains disabled unless
separately authorized and admitted; a context toggle does not start training.
No new Nessie capability is recorded as deployed at this checkpoint.

The original [Context Language Models paper](https://arxiv.org/abs/2609.37725)
studies model-controlled context and learned strategies. Its reported accuracy
and theoretical prefix-reuse FLOP result is not a provider dollar-bill promise.
The implementation preserves actual model edits and outcome-gated policy
learning instead of replacing that idea with deterministic summarization alone.
Cache receipts record final serialized requests and reported usage; a stable
cache key or smaller prompt is not evidence of cheaper accepted outcomes.

The bounded [live probe](../testing/context-policy-pilot.md) uses the actual
Nessie runner, frozen read-only sources, independent exact-answer checks,
Standard/Agent-managed pairs and reversed second-pair order on K3 and K2.8.
It has a finite shared allowance per model and stops further trials on a failed
mechanism check. This is not a heldout quality benchmark or promotion decision.
No default rollout or savings claim follows from a handful of successful trials.

Deep.agent [PR 9](https://github.com/UnlikeOtherAI/deep.agent/pull/9) merged as
`da9a2cb7df3fc92cc000d5cfdaa9d90e4111405b`. The tested dependency revision is
its immutable ancestor `b5b73fecf604efd369b47aa9aa3a40cd74085958`. The final
Windows restricted consumer used a fresh dependency store with Remember
unavailable, imported the package, and exercised the context exports.

A read-only model-list request with the existing Kimix credential succeeded on
7 October: `k3`, `k3-256k`, `kimi-for-coding`, and `kimi-for-coding-highspeed`.
The [official model configuration](https://www.kimi.com/code/docs/en/kimi-code/models.html)
identifies K3 and K2.8 Preview as distinct models. Availability is preparation,
not a completed live trial or a billing claim. The first bounded probe then failed before useful output on both models.
[Its complete result](2026-10-07-goals-context-evidence/pilot/initial.json) records
failed runs, missing usage, intact admitted requests and successful fixture cleanup.
The run-level unknown-liability gate stopped further spending on each model.
No subsequent paid probe has been launched. Missing usage is neither zero spend
nor a successful comparison; the full originally admitted allowance remains the
conservative upper bound because this initial report did not capture the root
reservation before cleanup. The harness now retains that state and redacted
error diagnostics before deleting its own fixtures. Future experiments must
account for this uncertainty rather than silently reset an allowance.

## Goal lifecycle boundary verification

The Windows Minis gate at `fdb038366` used the isolated
`nessie_goals_sol_20261007` database with:

```sh
pnpm exec turbo run test:goals build typecheck lint --filter=@nessie/worker --filter=@nessie/team-admin --concurrency=2
```

Build, typecheck and lint passed. Team-admin passed 17/17; worker passed 67/68,
with zero skipped tests. Actual runner/database cases passed for same-run Goal
creation and replay, answer evidence and completion, waiting and blocking without
another inference, classified Pause during a text-only provider response, live
amendment with an immutable predecessor, exact original and meaningful work on
Continue and human reply, revocable intermediate archives, and two sibling
helpers admitted in one batch. Completed, failed and cancelled helper returns
raced two fan-in calls and a stale Goal dispatch and persisted one successor,
its context/model/root pins and the existing checkpoint claim. A real parent
turn with no handover checkpoint also returned once after failed/cancelled helpers.

The one failure was the additional successful-child pipeline fixture: both child
runs completed, but the fixture called fan-in before the canonical reconciler
projected their terminal delegation states. `f2a335b3b` corrects that fixture to
race the actual reconciler and stale Goal dispatch. It is integrated in
`31873c0df`; this correction was not rerun in the Goal worktree gate. The final
integrated parent gate at `3efbe7c37` owns verification of that exact correction
and the full combined branch. These mock-provider/database checks do not claim a
live-provider economics comparison or deployment.
