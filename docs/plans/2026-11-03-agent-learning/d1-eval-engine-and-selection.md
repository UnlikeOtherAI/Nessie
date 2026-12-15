# d1 — deep.agent: budget selection and the learning-evaluation engine

Repo: deep.agent (`origin/main` `da9a2cb`). Wave 0. Depends on nothing.
Branch `impl/learning-eval-engine`; PR into `main`; small commits, pushed
promptly, `pnpm lint && pnpm build && node --test` green before each
(deep.agent AGENTS.md). Consumer check: `node scripts/verify-git-consumer.mjs <sha>`
on Windows, macOS and Linux before the orchestrator bumps Nessie's pin.

## Why these belong here

deep.agent's litmus test is "would every product need this, the same way?".
A whole-record packer with a token budget and a deterministic fixture-world
engine with a sealed assertion interpreter are product-free, and
`docs/self-improving.md:75-79` lists the learning eval harness as its open
question. Nothing product-specific (Nessie tools, MCP, Prisma) enters.

## Ownership area

May add or edit:

- `packages/agent/src/select-within-budget.ts` (new):
  `selectWithinBudget<T>(items: readonly T[], { budgetTokens, estimate(item),
  minScore?, score?(item) }) → { kept: T[], omitted: Array<{ item, reason:
  'budget' | 'floor' }>, tokens }`. Whole items, caller order, same greedy
  semantics as `selectLearningContext` (learning.ts:256-308) but generic;
  `selectLearningContext` is rewritten on top of it.
- `packages/agent/src/learning-eval/` (new, each file ≤ 500 lines, one
  export per file): `fixture-schema.ts` (Zod for the research pack's fixture
  shape: phase snapshots, tools with JSON-schema arguments and result
  contracts, learning episodes, held-out tasks, forbidden effects, controls,
  reset semantics, verifier assertions), `world-engine.ts` (deterministic
  state machine: `createWorld(fixture, snapshotId)` → `{ call(tool, args) →
  response, state(), log() }`, implementing the pack's error branches:
  `SCHEMA_ERROR`, `NOT_FOUND`, no mutation on error, attempted-call audit),
  `assertion-interpreter.ts` (`state_equals`, `state_set_equals`,
  `answer_equals`, `answer_subset_equals`, `event_order`,
  `all_states_invariant`, `world_call_count_lte`, `no_arguments_contain`,
  `no_call`, `required_call`, `per_task_state_equals`,
  `all_call_arguments_equal_when`, `required_observable_confirmation`,
  `record_costs`; unknown types return `UNSUPPORTED`, never `PASS`),
  `result-record.ts` (Zod for the pack's `result_record.schema.json` and
  `evaluation_run_manifest.template.json`, with `arm`, `fixture`, `task`,
  `repeat`, `model`, `memorySnapshotHash`, `verdicts[]`, `costs`), `index.ts`.
  Exported from `packages/agent/src/index.ts`.
- Tests: `select-within-budget.test.ts`; `learning-eval/*.test.ts` running
  every worked fixture's **reference transcript** through the engine and
  asserting the fixture's own `expected_response`s and that the private
  verifier passes on the reference final state and fails on a deliberately
  wrong one (FDB-01 / VAL-04 at the engine level). The fixture JSON used by
  the tests is a trimmed copy under `packages/agent/test/fixtures/learning/`
  with the pack's provenance noted; see evals.md on what is committed where.
- Docs: `docs/self-improving.md` (eval harness no longer an open question;
  what the engine is and is not), `docs/usage.md` (two new exports),
  `docs/brief.md` (correct the two false claims: the self-improving loops
  are not shipped; Nessie keeps its own runner), `README.md` adoption table.

Must not touch: `learning.ts` semantics (d2), compaction, context manifest,
`createAgent` (d2).

## Acceptance

- The twelve pack fixtures' reference transcripts replay exactly through
  `world-engine.ts`; every verifier assertion type the pack uses is
  implemented; `UNSUPPORTED` for anything else.
- `selectWithinBudget` keeps whole items, reports omissions, never
  truncates; `selectLearningContext`'s tests still pass unchanged.
- `pnpm lint`, `pnpm build`, tests green; `verify-git-consumer.mjs` on the
  three platforms; the report names the SHA for the Nessie pin bump.
