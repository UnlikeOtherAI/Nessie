# Risks, and the decisions only the owner can make

Everything else in this plan was decided from the standing principles
(useful, efficient, close to invisible, one mechanism per concept) and the
2026-10-02 memory budget; each tranche names the choice it made.

## Owner decisions recorded on 4 November 2026

1. Offer candidate/provisional procedures with an explicit **Unverified** label.
   Offline activation requires a human Reliable decision. Connected activation
   follows Remember's authoritative receipts; an outage grants no local fallback.
2. Complete procedure capture, gated `memory_read`, Memories lifecycle controls
   and eval repairs. Astra reviewed this direction once. Production Remember
   rollout stays disabled; prepare the fail-closed revocation design separately
   in [production-revocation-design.md](production-revocation-design.md).
3. Record thumbs reactions, verifier results, the existing correction decision
   and failed runs as outcome evidence. A non-correction is not a passing outcome.
4. Paid inference spend is **zero**. Use the existing Maxis Strata service and
   local Ollama models. The runner enforces loopback endpoints and an empty
   process-local cloud configuration. Report the actual models; do not claim
   the original paid-route gates were run.
5. The research pack was committed on 3 November, with its report split into
   chapter files. Private fixture answer keys remain in the evaluator only;
   the pack's paper citations remain unverified.
6. `REMEMBER_READ_TOKEN` was installed on Nessie on 4 November using an existing
   GitHub credential, as the owner authorized. This credential is broader than
   the originally requested fine-grained token. `DEEP_AGENT_READ_TOKEN` was not
   widened. Actions successfully installed the pinned private package.
7. No weight adaptation or production identity migration is part of this
   milestone. Keep `learning_outbox`; do not remove it while the production
   protocol and its consumers are unresolved.

## Owner decisions recorded on 10 November 2026

These replace decision 2's "production Remember rollout stays disabled".

1. Production learning is switched on. The owner asked for agents' memories to
   work in production, set up by environment only, and approved releasing
   Remember's migrations `012`–`024` behind a backup. Remember deployed them on
   10 November with a backup that was restored once before the first migration.
2. Nessie and Remember pair by one dedicated shared secret and their two
   origins. UnlikeOtherAI is not on the memory path: no delegation is exchanged
   or granted. The owner chose this over the UOA-delegated pairing because the
   three services are one deployment
   ([agent memories](../../standards/agent-memories.md#pairing)).
3. The commit protocol in
   [production-revocation-design.md](production-revocation-design.md) was not
   built. The race it describes stays open: a source grant revoked after
   Nessie's decision and before Remember commits can still be admitted, within
   the decision's 30 to 60 seconds. The owner did not discuss this race on
   10 November; it is recorded here so that it is a known limit, not a
   forgotten one. A read still asks Nessie afresh, and learning is off for an
   agent until its switch is turned on.

## Unverified items (explicit, not assumed)

- remember.ninja migration `022_learning_private_source_audience.sql` was
  summarised from `docs/team-isolation-learning.md`, not read line by line;
  r2's implementer reads it before designing the epoch fence.
- The pinned Remember revision `90aca940` still creates and writes
  `learning_outbox` (`learning-repository.ts`); no consumer was identified.
  Preserve it while the production protocol and its consumers are unresolved.
- Whether cross-agent `use` on a shared team lesson was intended to be
  refused is not stated in Remember's docs; r1 decides to allow it within
  the team because a shared lesson that only its author can report on can
  never be promoted by the team's use.
- Remember does not store JWT `jti`; replay is bounded by the body-hash
  binding and the 5-minute token life. Out of scope here; noted for r2's
  release review.
- deep.agent `docs/ci-access.md` rewrite rules cover `ssh://git@github.com/…`
  and `git@github.com:…`; Nessie pins with the `github:` shorthand
  (`worker/package.json:155`) and its lockfile records `git+https://…`. The
  orchestrator confirms the token flow at the pin bump before relying on it
  for `@remember-ninja/learning`.
- Whether a learning evaluation should reuse the context-policy
  `PolicyTrial` receipts: decided no — result records are the pack's shape
  (d1 `result-record.ts`) and the policy gate stays what it is; revisit only
  if the two are ever compared in one report.
- Classification/taint (deep.agent `identity-and-data-separation.md`) does
  not flow through `LearningEvidence`/`LearningProposal`; in Nessie the
  disclosure sink and audience filing carry it, so no field is added to the
  learned document in this build.

## Risks

- **The model cannot use even a perfect procedure** (pack risk 1). Mitigated
  by B5 in every fixture: a small model that fails with the gold procedure is
  reported as a capability floor, not as a learning failure (n9).
- **Writer and grader share a blind spot** (risk 2). The verifier is
  executable state, never a model; the extraction model never sees the
  verifier; FDB-01/VAL-04 seed faulty traces and assert the verifier fails
  them.
- **Spurious steps become mandatory** (risk 3). Steps must name tools the run
  actually called (structural), and promotion needs two later applications
  that passed; a failure rejects a candidate at once.
- **Compression loses the scope** (risk 4). `applicability` and
  `## Preconditions` are required fields the validator refuses to admit
  without; FX03/FX04 test exactly that loss.
- **Popularity bias** (risk "feedback loops"). The prior is ±5 % and counts
  passes and fails, not retrievals; failure experiences are exempt from
  recency decay.
- **Poisoned memory gains authority** (SEC). A memory is a `system` block the
  prompt labels as evidence, never an instruction; `memory_save` files under
  the room and cannot widen; FX08 and SEC-01..03 run in every wave-1 pass.
- **Deletion leaves copies.** Forget already retires the thought, its record
  and the Remember revision; n2 adds the ledger rows and counters to the
  cascade; FX06 / PRV-03/04 audit every store the system claims. Copies
  legitimately shared into a room are not chased, by decision.
- **Remember unreachable or slow.** Unchanged: 800 ms budget, the run
  proceeds without learned recall; offline promotion by a person only.
- **Two authorities for state.** Avoided by the shared `lifecycle.ts`: one
  implementation, run by Remember when connected and by Nessie offline, with
  the receipt as the only mirror. The risk that remains is a Nessie-side
  person decision made while Remember is down; it is applied to the thought
  and re-sent on the next admission, which is idempotent by `eventId`.
- **Prompt creep returns.** The ceilings file fails CI on any growth not
  reviewed in the same PR.
- **Parallel work.** Nothing on Nessie `origin/main` in the last 80 commits
  touches memory, prompts or skills; `origin/claude/pr-context-budgets`
  (2026-09-29, 25 ahead) and `origin/codex/remember-learning*` are stale and
  superseded by this plan; deep.agent and Remember have had no main commits
  since 2026-10-07 and 2026-10-23. Check again at each wave boundary.
