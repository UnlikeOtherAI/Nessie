# d2 — deep.agent: retire the unused learning helpers, fix the docs, close the compaction gap

Repo: deep.agent. Wave 3. Depends on n3 having proven Nessie's one-call
extraction against the wave-1 gates (evals.md). Branch `impl/learning-helper-retirement`.

## Why

`distilLearning` and `verifyLearning` (`packages/agent/src/learning.ts`) are
exported, tested and imported by no consumer. They propose one document
revision per model call and verify it in a second call, carry no disclosure
classification and no scope, and cannot return several typed candidates —
the shape Nessie's consolidation needs and Remember's `admit` accepts. Once
Nessie's path is proven, keeping them is a second mechanism for the same
concept. `docs/identity-and-data-separation.md`'s classification wall does not
flow through `LearningEvidence` / `LearningProposal` either (no field), which
is the other reason not to adopt them.

## Work

- Remove `distilLearning`, `verifyLearning`, `DistilLearningInput`,
  `VerifyLearningInput`, `LearningInference`, their prompts and tests; keep
  `LearningEvidence`, `LearningDocument`, `LearningProposal` and
  `LEARNING_DOCUMENT_ROLES` as the shared vocabulary (Nessie's
  `learning-record.ts` maps onto them), and `selectLearningContext` on top of
  d1's `selectWithinBudget`.
- `docs/memory.md`, `docs/self-improving.md`, `docs/usage.md:271-276` (drop
  `agent.propose`/`approve`, which the `Agent` interface never had),
  `docs/fusion.md` (mark `fuse()` unbuilt), `docs/architecture.md`
  (`@deep/gate` and `@deep/tools` do not exist).
- `createAgent` passes `contextPlan`, `generateNote` and the model to
  `runAgenticLoop` so agents built on it compact instead of only trimming
  (agent.ts:300-343) — a deep.agent correctness fix, unrelated to Nessie's
  loop, listed here because it was found during this survey.
- Consider `skill-artifact.ts` / `materialized-skill.ts`: still unused by any
  consumer; the process-local `WeakSet` seal (materialized-skill.ts:18)
  means a materialised skill cannot be persisted. Leave in place; record in
  `docs/self-improving.md` that Nessie's learned procedures use Remember
  revisions, not closed artifacts, and why (evidence lifecycle, team
  sharing, forget cascade).

## Acceptance

`pnpm lint && pnpm build && node --test` green; `verify-git-consumer.mjs`;
Nessie's pin bump compiles with the removals (Nessie imports none of them).
