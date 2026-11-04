# Risks, and the decisions only the owner can make

Everything else in this plan was decided from the standing principles
(useful, efficient, close to invisible, one mechanism per concept) and the
2026-10-02 memory budget; each tranche names the choice it made.

## Open decisions for the owner

1. **Candidates in production.** A procedure learned from one run is offered
   to later runs as a marked `candidate` index line (n4) so it can earn the
   two verified applications that promote it. The alternative — offer nothing
   until a person marks it reliable — never learns on its own. Recommendation:
   offer candidates, marked; the Reliable switch remains the override.
2. **Remember in production (r2).** Promotion by evidence, cross-agent shared
   lessons and the evidence line in the Memories tab need a connected
   Remember; nessie.works has none, the release is gated by Remember's
   readiness docs, and the source-epoch fence in r2 is new design. Decide
   whether r2 is part of this build's milestone or a separate ops release
   after it. Recommendation: build r2 in wave 1 and schedule the
   owner-approved window after the wave-1 gates; waves 0–1 are complete
   without it in offline mode (human-only promotion).
3. **Thumbs reactions as outcome evidence (n2).** 👍/👎 on an agent reply are
   mapped to pass/fail for the memories that run applied. They are a closed,
   structural vocabulary, not message content, but they are the only place
   this plan reads a reaction's meaning. Recommendation: yes.
4. **Real-model evaluation spend.** `eval:learning` on the three Ledger
   routes (`deepseek-flash`, `qwen3.8-27b`, `anthropic/claude-haiku-5.5`) at
   evals.md's wave-1 scale is roughly 9 fixtures × 6 arms × 3 repeats × 3
   routes ≈ 490 held-out runs plus episodes; the harness reports the actual
   bill. A spend cap per `eval:learning` invocation needs the owner's number.
5. **Committing the research pack.** Done 2026-11-03 as recommended (report
   split into three chapter files for the markdown limit). Recommendation was: commit under
   `docs/plans/2026-11-03-agent-learning/research/` the report
   (`agent_learning_research_report.md`), `README.md`, `evaluation_protocol.json`,
   `evaluation_catalogue.csv`, `worked_fixtures_README.md` and
   `source_register.json` (≈ 440 KB), with a one-paragraph provenance note
   that the catalogue's paper citations are unverified. Do **not** commit
   `worked_fixtures.json` to docs: its answer keys become the harness's
   `private/` fixtures (n8) and d1's trimmed engine test fixtures, which is
   where they are shielded from the evaluated agent. Skip the `.xlsx`, `.zip`
   and JSON duplicates.
6. **A new CI/Docker secret, `REMEMBER_READ_TOKEN`.** Nessie adopting
   `@remember-ninja/learning` by Git pin needs a fine-grained read token for
   that repository, scoped like `DEEP_AGENT_READ_TOKEN` and never widened
   from it (deep.agent `docs/ci-access.md`). The orchestrator cannot mint it.
7. **Weight adaptation stays out** (overview). Confirm, or name the model and
   training path that would make SML-01's capability floor actionable.

## Unverified items (explicit, not assumed)

- remember.ninja migration `022_learning_private_source_audience.sql` was
  summarised from `docs/team-isolation-learning.md`, not read line by line;
  r2's implementer reads it before designing the epoch fence.
- `learning_outbox`'s intended purpose is named in no Remember doc; r1 drops
  it on the evidence that nothing reads it. If a consumer was intended, r1's
  report says so and the drop migration is withheld.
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
