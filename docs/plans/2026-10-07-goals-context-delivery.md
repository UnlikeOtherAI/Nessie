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
| Context persistence | At `2b1fb6b88`: 51/51 context cases and 38/38 existing-path integration cases, zero skips; both sixty-turn strategies, exact revision/source checks, private delegation, takeover and effect replay passed | Mock transport and real database; OS process kill and live-provider quality remain unverified |
| Build and harness | At `0dd63db0f`: worker dependency closure 32/32, live-pilot typecheck and CI policy ratchet 16/16 passed | Final merged checks pending |
| Integrated parent gate | At `3efbe7c37`: worker Goals 68/68, context 51/51, existing-path integration 38/38 and generic workers 103/103; 36/36 focused tasks. Worker build/lint/typecheck 96/96 tasks, pilot typecheck, team-admin Goals 17/17 and runtime 717/717 passed, zero skips | The generic worker count changed because one helper case moved to the Goal collection; no case was removed. Later shared-room compatibility and archive changes require their own focused proof |
| Full worker regression | Earlier full collections exposed continuation and fixture regressions; the integrated parent focused gate above passes the affected paths. CI at `2ea8763df` passed all three API shards, worker unit, worker database shard 1 and other-package tests; shard 2 exposed the duplicate checkpoint claim and an archive fixture field, both corrected in the final source | Superseded or cancelled full suites are not recorded as passed. Final complete CI remains required |
| Final Goal and continuation gate | At `986a187a4`: 86/86 Goal database tests and 96/96 worker lint/typecheck/build tasks, zero failures, cancellations or skips | Actual shared-room reply/Continue, source refusal, drained-worker settlement and pinned-model budget denial; mock providers on Windows, not live-model quality proof |
| Archive and source authority | At `88a07e555`: context 52/52 and generic workers 103/103; at `4967d9ec8`: 96/96 worker build/lint/typecheck tasks and 5/5 focused evidence cases; zero skips | Exact predecessor inline origins, validated page metadata/cursors, current-team source moves and explicit room-grant revocation; broader counts belong to the earlier revision |
| API compatibility | At `24329c976`: 106/106 focused tests, 36/36 test/build tasks and 72/72 API/dependency lint/typecheck tasks passed, zero skips; pilot typecheck passed without emitted source JavaScript | Auth/SSO, canonical pause, Goal enqueue identity and voice catalog setup/reconnect covered; fixture/runtime proof, not a live voice call |
| Connector catalogue regressions | At `8a665d8b4`: 501/501 tests and 57/57 build/lint/type/test tasks, zero skips | Existing refresh/purpose metadata fixtures and all original cases preserved after fixture separation |
| Model and portable configuration | At `bf0fcc24e`: runtime model discovery 12/12 and Agent Store 199/199, zero skips | Confirms exact explicit Kimi effort and context-strategy round trips; not model-quality evidence |
| Shared workers | At `f2a335b3b`: 104/104 focused tests and 66/66 build/lint/test tasks, zero skips | Actual inline cancellation, private/named delegation, same-model pins, checkpoint and no-checkpoint fan-in races; no guarantee for an external transport that ignores cancellation |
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
The final integrated revision and required CI checks are recorded by the delivery
pull request. Local proof above is scoped to its stated revision and fixtures.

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

## Existing-path compatibility follow-up

The whole-repository CI run also exercised callers outside the initial focused
collections. Isolated API route mocks now preserve the canonical database export
surface and override only the effects they fake. Voice setup consumes the generated
`ToolCatalog` capability directory directly. Typed execution can discover those
facts through catalogue operations but currently omits `snapshot().instructions`
at its inference boundary. The [rebased discovery tranche](2026-09-29-prepared-runs/prompt-layout.md)
owns a bounded typed projection; moving briefs out of the stable gateway schema
must not remove voice discovery. Existing tool authorization remains unchanged.

Ordinary shared cloud checkpoints retain their authorized teammate continuation.
A single predecessor gate serves early reply admission, manifest inheritance and
archive expansion. The successor keeps its actual actor and must pass current
source checks. Private agents, personal/local routes, delegated identities and
Goal ownership retain their strict boundaries. Only a pending, unused run with
an atomically claimed checkpoint may adopt its predecessor's exact context
policy; a changed Agent setting cannot silently change ongoing work. This is an
additive database migration, not a general exception to immutable admitted pins.

The parent clean-source API gate at `24329c976` passed all 106 cases and all
72 lint/typecheck tasks, with zero skips. Its dedicated database applied the
additive predecessor-policy migration successfully. Pilot typechecking now sets
`noEmit` in its own configuration; the check passed and left zero generated
JavaScript files alongside source. Earlier accidental emissions were removed
only from the parent's verification checkout before this rerun.

The ordinary setup path now reads only an already-admitted checkpoint. Negative
Goal-owner and source-revocation tests exposed a second candidate-claim call
there; leaving it in place would bypass an earlier refusal. That duplicate was
removed from the existing setup path rather than hidden behind another guard.

Existing cloud provider/model pins are applied to the live reply context through
the same projection used at ordinary admission. The budget gate treats a complete
existing pin as authoritative even without an Outcome profile, so a cheaper-model
verdict cannot silently change an admitted model. Unpinned ordinary work retains
its existing budget policy.
