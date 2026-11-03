# n2 — Experience records and outcome attribution

Repo: Nessie. Wave 0. Depends on nothing (reports to Remember use the
existing `use` endpoint; the readable-cohort widening in r1 only makes shared
lessons reportable too). Branch `claude/learning-n2-outcomes`.

## Outcome

Every run leaves a record of which memories it was shown, which it applied,
and how it went — from independent evidence, never from the agent's own
claim — and failed runs leave an episode too. Ranking reads that evidence
instead of the dead outcome term.

## Ownership area

May edit:

- `api/prisma/schema.prisma` + one migration: `thought_recalls` gains
  `run_id uuid null` (indexed with `thought_id`), `applied_at timestamptz null`,
  `outcome text null` (`pass | fail | unknown`), `outcome_source text null`
  (`verifier | next_turn | reaction | terminal`), `outcome_at`; `thoughts`
  gains `applied_count`, `passed_count`, `failed_count` (int, default 0).
  `match_thoughts_in_scopes` (new migration, same function name): replace the
  `thought_outcome_score` term with Remember's shape,
  `(1 + 0.05·min(1, ln(1+applied+passed)/ln 11) − 0.05·failed/(applied+passed+failed+1))`
  as a multiplier on the fused score; keep recency. Mirror in
  `packages/retrieval/src/fusion.ts`.
- `packages/memory/src/recalls.ts` (`logRecalls`, `markRecallsInjected`,
  `markRecallsReferenced` take `runId`; new `markRecallApplied`,
  `recordRecallOutcome` which also bump the thought counters in the same
  transaction), `packages/memory/src/lifecycle.ts` (`recordOutcome` becomes the
  one writer both the API route and the worker call).
- `packages/memory/src/consolidate.ts:336-505` (`consolidateRunMemories` no
  longer skips `failed`/`cancelled`/`stopped` runs: it files the deterministic
  episode with `metadata.episode = { outcome, failureReason, toolNames,
  toolCallIds }` and runs **no** extraction call for them in this wave),
  `consolidation-candidates.ts`, `worker/src/run/memory-consolidation.ts`.
- `worker/src/run/execute/run-setup.ts:193-202` (`recallAndMark` passes
  `runId`), `worker/src/run/completion-followup.ts` (terminal outcome write),
  `worker/src/run/execute/run-job-dispositions.ts` (failure/cancel path
  writes `outcome: fail, source: terminal` for applied memories only).
- The existing per-message Jev decision — `decideOneOnOneTurn`
  (`worker/src/run/orchestrate-one-on-one.ts`) and the room-policy decision
  of [channel-decision-policy.md](../../standards/channel-decision-policy.md)
  — gains one typed field `correctsPreviousReply: boolean` in its answer
  schema (`packages/schemas/src/channel-decisions.ts`). No new call: the
  implementer locates the one place each decision's question is built and
  adds the field there; rooms whose policy never asks Jev write no outcome.
- Reactions: the existing reaction write path (`api/src/services/…reactions`)
  publishes `pass` for 👍 and `fail` for 👎 on an agent reply whose run applied
  memories — the two reaction kinds are structural, a closed vocabulary, not
  message content.
- `worker/src/run/learned-memory.ts:242-266` (`reportLearnedUse` gains
  `kind: 'outcome'` with `outcome`, `contextTokens`, `cost`, `reason`;
  fire-and-forget as today).
- Tests: `packages/memory/test/recalls.test.ts`, `worker/test/db/memory-outcomes.test.ts`
  (new), `worker/test/db/memory-capture.test.ts` (failed-run episode),
  `worker/test/db/memory-learned-recall.test.ts` (outcome use report through
  `remember-fixture.ts`), `worker/src/run/orchestrate-one-on-one.test.ts`.
- Docs: `docs/standards/disclosure-boundaries.md` → "Learning after a run",
  `docs/standards/agent-memories.md` → "Use", `docs/plans/2026-04-08-memory-reasoning-outcome-tracking.md`
  (mark its outcome tables as now written by the run pipeline).

Must not touch: prompt assembly (n1), the procedure format (n3), the
Memories tab (n5).

## Definitions

- **Injected**: the thought was in the memory block (`was_injected`), with
  `run_id`.
- **Applied**: the run read it whole through `memory_read` (n4 writes it; n2
  provides `markRecallApplied`), or — for a thought shown as a line — the
  reply cites `[memory <id>]` (structural id match, `was_referenced`).
- **Outcome** for the memories a run applied, first source wins, later
  sources overwrite only `unknown`:
  1. `verifier` — the evaluation harness (n8) through `PUT /api/thoughts/recalls/:id/outcome`
     (new route beside the existing signal route, super-admin or harness
     token only).
  2. `next_turn` — the next human message in the same thread is decided by
     the existing Jev call; `correctsPreviousReply` → `fail`, else `pass`.
     Rooms whose policy skips Jev write nothing (`unknown`).
  3. `reaction` — 👍 `pass`, 👎 `fail` on the reply.
  4. `terminal` — a run that failed or was cancelled after applying a memory
     writes `fail`; a completed run writes nothing by itself (completion is
     not evidence of correctness).
  A memory merely injected gets no outcome. Exposure is not use.
- **Failed-run episode**: `experience` thought, importance 0.5, content
  "Run failed for <task>. User asked: … Stopped: <failure notice>. Tried:
  <tool names in order>.", filed under the room like a completed episode,
  excluded from team widening, `episode.outcome = 'failed'`.

## Acceptance

- `DATABASE_URL=… pnpm exec turbo run test:memory-outcomes --filter=@nessie/memory --filter=@nessie/worker --filter=@nessie/api --concurrency=2`
  (new gate) proves: a run's ledger rows carry its `run_id`; `memory_read`
  stub marks applied; a 👎 reaction writes `fail` and bumps `failed_count`;
  a Jev next-turn `correctsPreviousReply=false` writes `pass`; a failed run
  files an episode and writes `fail` for applied memories only; ranking
  prefers a thought with 2 passes over an equal one with 1 fail, within ±5 %;
  the `use` outcome report reaches the Remember stand-in with the run id.
- `test:source-provenance`, `test:local-memory`, `test:remember-protocol`
  still green.
- The existing `user_signal` route is left as is but documented as superseded
  by outcomes; no UI for it is added.

## Docs

disclosure-boundaries.md "Learning after a run": one paragraph on failed-run
episodes and outcome attribution; agent-memories.md "Use": the four sources
and that Remember receives `outcome` events after the run.
