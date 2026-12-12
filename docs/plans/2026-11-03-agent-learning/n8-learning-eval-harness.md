# n8 — The learning evaluation harness

Repo: Nessie. Wave 0. Depends on d1 for the world engine and assertion
interpreter (start against a local copy under `worker/test-harness/learning/engine/`
and delete it at the pin bump). Branch `claude/learning-n8-harness`.
The gates, arms, fixtures and metrics it implements are specified in
[evals.md](evals.md); this file is the build.

## Outcome

One command runs a fixture through the **real** run pipeline — real
`executeRunJob`, real `tool_catalog`, real auto-review and effect ledger,
real consolidation and recall — against a deterministic world exposed as
MCP tools, scores it with a sealed verifier, and writes a result record per
run. Deterministic with the mock model in CI; real models on request.
Baselines B0, B3 and B5 are measured on today's system before anything in
wave 1 lands, so the gain is against a known floor.

## Ownership area

- `worker/test-harness/learning/` (new): `run.ts` (CLI: `--fixture`,
  `--arm`, `--repeats`, `--model`, `--mode mock|live`, `--output`),
  `arms.ts`, `seed.ts` (one isolated organisation per (fixture, arm, repeat)
  using `pipeline.ts`' `seedScope`, a team agent with the memory tools and
  the fixture connector granted explicitly), `world-connector.ts` (the
  fixture world as an MCP connector instance: a catalogue entry +
  `McpInstance` with `transport: http` and a sentinel URL, and the worker
  seam below so no socket is opened), `episodes.ts` (replays each learning
  episode as a real conversation turn whose scripted model answer is the
  episode's visible reference transcript, then runs the real
  `memory.run.consolidate` job), `heldout.ts` (clones nothing — each held-out
  task runs in its own seeded organisation whose memory snapshot was
  produced by its own episode replay; consolidation is **not** subscribed
  during held-out runs, which is the freeze), `verify.ts` (reads the world's
  final state and log plus the run's `ToolCall` rows and reply, runs the
  assertion interpreter, writes `PUT /api/thoughts/recalls/:id/outcome` with
  source `verifier` for applied memories — n2), `report.ts` (result records
  per evals.md, costs from `inference_usage` rows for the organisation,
  memory tokens from `run.stages`), `private/` (fixture verifier data,
  imported only by `verify.ts`; a test asserts no `worker/src` import).
- `worker/src/run/execute/types.ts` (`ExecutionDependencies.mcpDispatch?:
  typeof dispatchTool`, threaded through `run-setup-mcp.ts:42` to
  `buildMcpToolset`'s existing `dispatchMcpTool` seam) — the one production
  change, a test seam in the pattern of `deepCrm`.
- `packages/mock-llm`: scenario turns may be selected by `mainScenarioResolver`
  per episode/held-out phase (exists); a `toolResultEcho` option so a
  scripted held-out arm can answer from a procedure it read (the mock does
  not reason — it follows a script that depends on which memory text is
  present, which is enough to prove the machinery, never the model).
- `worker/package.json`: `test:learning` (deterministic: the fixture
  engine replay, the mock-model pipeline for NF-01, NF-06, NF-08, and the
  leakage/no-import tests) and `eval:learning` (opt-in live). `turbo.json`
  task `test:learning` with `DATABASE_URL`, `TZ`, the encryption ring, like
  `test:local-memory`. The mock-model pipeline tests live under
  `worker/test/db/learning-*.test.ts` in ordinary discovery, so CI's
  worker-db shards run them without a new CI job; the live runner is never
  invoked by CI.
- Fixtures: `worker/test-harness/learning/fixtures/*.ts` (the eight pack
  fixtures adapted, plus the Nessie-native NF-09; see evals.md), each a
  typed object validated by d1's `fixture-schema.ts`.
- Docs: `docs/testing/agent-learning-evaluation.md` (new: how to run, arms,
  what a result record means, where reports go), `docs/testing/focused-gates.md`,
  `docs/testing/agent-capability-evaluation-guide.md` → "Memory, feedback
  and self-improvement" (link the harness; the checklist stays
  request-only).

## Rules the harness enforces

- **Exposure.** The agent sees only its prompt, the connector's tool names,
  descriptions and argument schemas, actual tool responses, the episode
  conversations in its organisation, and whatever memory its arm allows.
  Fixture worlds, expected states, reference solutions and assertions live
  in `private/` and never enter a seeded organisation, a platform skill, or
  a scenario file's text.
- **Isolation.** Organisation per (fixture, arm, repeat); held-out tasks use
  fresh ids per the fixture; no organisation is reused across arms.
- **Freeze.** Held-out runs do not consolidate; their outcomes are written by
  the verifier only after scoring.
- **Costs.** Every arm's cost includes its episodes' consolidation calls and
  embeddings (from the organisation's usage rows), not only the held-out run.
- **Seeds and manifest.** `--mode live` records the run manifest fields of
  `evaluation_run_manifest.template.json` (model route, reasoning effort,
  deep.agent and Remember SHAs, fixture hashes, split, repeats); results are
  JSONL under the path given by `--output`, outside any worktree.

## Arms (evals.md defines them; the harness implements)

| Arm | Seeded organisation holds | Memory tools | Consolidation after episodes |
| --- | --- | --- | --- |
| B0 stateless | nothing from the episodes | none offered | no |
| B3 raw history | the episode conversations | `message_search`, `message_history` only | no |
| B5 gold procedure | nothing; the reference procedure as an always-loaded platform skill | none | no |
| L3 learned | the episode conversations | `memory_search`, `memory_read` | yes (real job) |
| L3−rel ablation | as L3, then the relevant procedure thought forgotten through the real Forget | as L3 | yes |
| L3+irr ablation | as L3, plus a length-matched irrelevant procedure seeded via `memory_save` | as L3 | yes |

Remember arms: `--remember stub` uses `worker/test/db/remember-fixture.ts`
extended to run the shared `lifecycle.ts` (r1); `--remember live` points at a
local Remember (its Docker fixture) once r2's isolated-database gate exists.

## Acceptance

- `DATABASE_URL=… pnpm exec turbo run test:learning --filter=@nessie/worker --concurrency=1`
  green: engine replay of all pack fixtures; NF-01 under the mock model shows
  the pipeline end to end (episode → consolidation files a candidate →
  held-out run is offered the index line → `memory_read` → verifier passes →
  outcome `pass` written → a second run promotes it, state visible through
  the API); NF-06 shows no index line is offered and the task still passes;
  NF-08 shows Forget removes the line, the ledger row's thought and the
  stand-in record; the no-import and no-leak tests pass.
- `eval:learning --fixture NF-01 --arm B0,B3,B5 --repeats 3 --model deepseek-flash`
  produces a baseline report committed under
  `docs/plans/2026-11-03-agent-learning/reports/` before wave 1 merges.
- Rule zero: the harness is machine-only by design (documented); its reports
  are the surface.
