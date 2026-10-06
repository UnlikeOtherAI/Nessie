I have enough verified evidence. Writing the independent review report now.

---

# Independent Adversarial Review — Goals, Context and Learning Plan

**Reviewer:** Kimix (independent, no peer coordination). **Verdict:** the plan is unusually well-grounded — nearly every claim I checked about the audited baselines proved accurate — but it contains two genuine blockers (P0), both of the same species: the plan says "reuse and verify" where the verified code shows the mechanism does not exist yet.

## What checked out (so the objections below are calibrated)

- `worker/src/run/execute/inline-workers.ts:77` passes `runInference: input.inference.runUtility` into `runDelegate`, and `executorDescriptors: []` at line 76 — the plan's "model inheritance is an explicit integration change" and "omits executorDescriptors" claims are exactly right.
- `worker/src/run/delegate.ts:26` ("Do not ask follow-up questions") and `DELEGATE_BUDGET` (`worker/src/run/run-budget.ts:109-118`: 6 iterations, 30k tokens, 90s) confirm the disposable one-shot contract.
- `packages/team-admin/src/outcome-job-lifecycle.ts:6-7,15,26` — `finishOutcomeJob` is lead-judgement and closes `needs_access` jobs, as claimed.
- `packages/runtime/src/tool-catalog.ts:56` — `boundedSummary` silently truncates at 600 chars today; the plan's "reject at validation" is a real behavior change, correctly identified.
- `packages/runtime/src/inference/connectors/kimi-messages.ts:88-95` — `cache_control: ephemeral` breakpoints already exist on the Kimi route. No `tool_reference`/`tool_addition` anywhere in the runtime. The plan's converter claims are accurate.
- deep.agent `prompt-layout.ts`, `context-pruning.ts`, `learning.ts`, `skill-artifact.ts` exist at base `5b96cfa` with the properties the plan attributes to them (caller-attested outcomes, storage-free helpers, `fenceUntrusted`).
- `packages/memory/src/lifecycle.ts:17` — `recordOutcome` confirmed as a thought-outcome updater, not a run evaluator.

## P0 — Blockers

**P0-1. There is no shared-root budget reservation to "reuse and verify."** The plan repeatedly says to "reuse and verify the current paid-dispatch admission/reservation path under concurrent helpers." What exists: per-run-payload credit admission at `packages/db/src/queue.ts:121-145`, which resolves `min(agentCap, explicitCap)` fresh for *each* run job, plus post-hoc metering ("the calling run's own budget meters what it spends", `worker/src/run/run-budget.ts:118`). The only reservation primitive found, `reserveLocalInferenceResource` (`worker/src/task-sets/admission.ts:55`), reserves local inference capacity — not customer credits. Consequences: (a) "never reset the root allowance at a new physical run" contradicts the current admission shape, which re-admits every continuation against the full cap; (b) N parallel helpers each admitted against the same cap can overshoot the root by N−1×cap with no atomic check — acceptance case 9 is unbuildable on the current path. **Smallest correction:** Stage 0's exit proof must name `queue.ts:121-145` and `run-budget.ts` explicitly and state that an atomic shared-root reservation ledger (admit/settle under concurrency and cancellation) is *new* work, scoped in Stage 1–2, not a verification of an existing path. Without this, the entire economics story ("unchanged root budget" in Stage 2's exit proof) is aspirational.

**P0-2. The "small shared lifecycle policy" is not small, and "lightweight OutcomeJob" conflicts with OutcomeJob's own approval invariant.** The two designated owners have disjoint state machines: OutcomeJob is `planning | working | needs_access | completed | stopped` with **immutable setup revisions and an approval pointer** (`api/prisma/schema.prisma:3984-3992` — "A proposed setup is immutable. Approval points at this exact revision"), while AgentTicketWork is `queued | active | parked | waiting_machine | done | cancelled | failed` (`api/prisma/schema.prisma:5090`). The plan's seven-state goal table (Active/Waiting/Paused/Blocked/Budget-limited/Complete/Cancelled) maps onto neither, and no mapping is given. Worse, "a lightweight OutcomeJob … no team or Agent Designer required" and "goal creation does not approve a team setup" imply bypassing the setup-revision approval path — the exact mechanism that prevents model-authored scope changes. Either conversational goals get a new `kind` on OutcomeJob that skips planning/approval (a fork of the lifecycle, which the plan itself prohibits), or they inherit the approval ceremony (contradicting "no second approval ceremony" for amendments). **Smallest correction:** add an explicit state-mapping table (goal state → OutcomeJob status, goal state → AgentTicketWork status, including `parked` vs Paused and `needs_access` vs Blocked) and state, in the plan, that conversational goals carry a `goalSpec` on OutcomeJob with the setup-revision flow *not applicable*, justified in one paragraph. This is a blocker because "keep one owner" is the plan's own stated defense against the prepared-runs overlap, and the current text leaves two implementable-but-incompatible readings.

## P1 — Must fix before the affected stage

**P1-1. The interactive auto-continuation gate is unnamed and load-bearing.** `worker/src/run/execute/continuation.ts:29-36`: "An interactive run never auto-continues" — enforced by `isInteractiveRun`/`shouldAutoContinue`. Goal mode must admit continuation for *goal-bound interactive runs only*. The plan's queue/transaction paragraph never names this gate. If the extension is done loosely, ordinary chat inherits autonomous continuation and acceptance case 1 fails; if done by a second path, it's the parallel-queue defect. Name the seam and the single condition under which it opens.

**P1-2. Provider-native claims outrun the provider registry.** `ModelProviderName` (`packages/runtime/src/inference/types.ts:3-13`) contains **no Anthropic/Claude provider** — the only Anthropic Messages wire in the runtime is the `kimi` connector (`packages/model-subscriptions/src/adapters.ts:152-155`). So the plan's Claude-cited capabilities (deferred tools, mid-conversation additions) require a *new connector*, not just "generalising the Kimi Messages connector," and any Claude reached via `openai-compatible` today cannot carry `cache_control` at all. Stage 4's exit proof ("native beta failure does not block other supported routes") should enumerate which routes actually exist: Kimi Messages (cache breakpoints yes, tool_reference no) and Chat Completions routes (neither). The plan's Stage 0 does say "explicit work, not configuration already done" — keep that sentence, but delete any reading in which Claude-native caching is one generalisation away.

**P1-3. Ownership collision with the prepared-runs plan.** `docs/plans/2026-09-29-prepared-runs/` contains `prompt-layout.md`, `compaction.md`, and `conversation-checkpoint.md` — direct contract overlap with Stage 1's manifest/assembler. The plan says "reconcile … keep one owner" but never says which document owns the prompt-layout contract. Decide in Stage 0; otherwise two PRs will both legitimately claim the same seam.

**P1-4. Worker budget derivation is unspecified.** The durable generic worker inherits the parent's model but its envelope is undefined: today's delegate gets a fixed `DELEGATE_BUDGET` (30k tokens/90s), absurd for "substantial workflows," and the plan only says "the remaining shared allowance." Specify how the worker's per-turn envelope derives from the root reservation (P0-1) — a fraction, an explicit assignment field, or unbounded-but-metered — because this choice changes the deadlock profile (a worker holding most of the root while the parent waits).

**P1-5. AgentDelegation's target is a real Agent row.** `api/prisma/schema.prisma:3893` requires `targetAgentId` FK'd to a genuine `Agent`. The plan says "no permanent agent identity per domain" and "reuse durable temporary AgentDelegation" but never names which Agent is the target of a generic-worker delegation (per-assignment ephemeral Agent? the parent agent itself?). Also, "exact question/answer routing" is asserted as existing; the model shows `resultText`/`error`/`status` but no question/answer fields — the Waiting-with-question mechanism needs verification before it's claimed as reuse. (`requestingUserId` is nullable — good, no fake human is forced.)

## P2 — Refinements

- **Consent gray zone untested.** "Set a goal or an equivalent clear request" is model-judged; acceptance cases test the two poles (weather chat, explicit ticket) but nothing between ("keep at this until it works"). Add ambiguous-phrasing eval cases with a predeclared consent policy.
- **Goal binding vs ticket thread reuse.** AgentTicketWork's thread is "reused when the ticket comes back" (`api/prisma/schema.prisma:5086`); "one active goal per work thread" needs a sentence on goal survival across ticket reactivation.
- **Redaction reproducibility.** "Byte-identical admitted content" plus "required secret redaction before freezing" requires redaction to be deterministic per revision or the redacted bytes stored; state which.
- **Atomic groups.** `withoutOrphanedToolImages` (`worker/src/run/context-compaction.ts:42-44`) currently *drops* orphaned image turns post-compaction. Under model-managed edits, dropping must stay harness-enforced validation (reject an edit that orphans an image turn), never a model option — say so explicitly in the edit-validation contract.
- **600-char brief migration.** Validation-reject replaces silent truncation; confirm no shipped brief in `packages/schemas/src/tool-categories.ts` currently exceeds the limit, or Stage 3 breaks existing installs.

## Work to delete or defer

- Defer the "small weaker-model/route control" to a second evaluation round — the first pilot's variance estimate doesn't need it, and it doubles the matrix.
- Defer local-program purpose descriptors to the second half of Stage 3; connector descriptors alone exercise the contract.
- Delete nothing structural — the plan already correctly deletes the generic execution gateway and defers beta inline definitions/removals.

## Acceptance gaps

1. No case exercises **P0-1 under cancellation mid-settlement** (helper cancelled after admission, before settlement — does the reservation leak?).
2. No case covers a **goal-bound interactive run racing the 12-attempt auto-continuation backoff** (`continuation.ts:41-44`) against a user's new message — the "user input takes precedence" claim is untested at the slot level.
3. Case 2 verifies hash identity but not **redaction reproducibility across restart** (P2 above).
4. No case tests **goal state surviving AgentTicketWork `parked`** (machine wait) — the state-mapping gap (P0-2) made concrete.
5. Discovery eval lists strong prompt categories but omits **a permitted capability whose descriptor is absent** — the "bounded factual summary, never invented abilities" path has no acceptance case.

## Bottom line

Land the plan after: (1) reclassifying shared-root budget reservation as new work with named seams, (2) adding the goal-state→owner-state mapping and the OutcomeJob approval-bypass justification, (3) naming the interactive-continuation gate, and (4) scoping Claude-native caching as new-connector work. Everything else is refinement. The plan's self-aware hedges ("experimental question," "targets, not existing results") are appropriate and should survive review intact.