# n4 — Applicability recall, index lines and `memory_read`

Repo: Nessie. Wave 1. Depends on n1 (budget packer and adapters) and n3
(procedure metadata). Branch `claude/learning-n4-recall`.

## Outcome

A run is offered at most three procedure index lines that fit its tools, its
budget and the score floor; it reads the one it needs whole with
`memory_read`; reading records `applied`; suspended and rejected items are
never offered automatically. Every line and read passes the one gate and
feeds the disclosure sink.

## Ownership area

May edit:

- `worker/src/run/execute/memory.ts` (`recallMemories`: procedure candidates
  selected from the same search, state and tool filters, index-line rendering,
  dedupe against Remember descriptors by `thoughtRecordId`),
  `worker/src/run/execute/memory-budget.ts` (swap the local packer for
  deep.agent's `selectWithinBudget` after the orchestrator's pin bump).
- `worker/src/run/execute/learned-recall.ts`, `worker/src/run/learned-memory.ts`
  (`discover` descriptors of role procedure/template/example become index
  lines through the same renderer; `materialise` is called only by
  `memory_read`, with `maxTokens` passed as bytes).
- `packages/runtime/src/builtin-memory-tools.ts` (new `memory_read`
  definition: `knowledge` category, default-on beside `memory_search`,
  `effect: read`, excluded for confined runs exactly like the other two —
  `CONFINED_RUN_MEMORY_TOOL_IDS`), `worker/src/run/pa-tools/memory-tools.ts`
  (handler: resolve thought or Remember revision by id, gate through
  `recallMemories`' lineage path, 4,000-char bound with `nextOffset`,
  `markRecallApplied`, sink stamp via `admitRememberedThoughtLineage`).
- `worker/src/run/execute/memory.ts` `buildMemoryToolsBlock`: one sentence for
  `memory_read` ("An index line names a procedure; read it with memory_read
  before applying it").
- `worker/src/run/context-compaction.ts` (memory ids from `memory_read`
  results are kept as sources by the note).
- `packages/retrieval/src/thoughts.ts` (the search returns `similarity` so
  the floor can be applied; already in the ledger row).
- Tests: `worker/src/run/execute/memory.test.ts`, `worker/src/run/pa-tools/memory-tools.test.ts`,
  `worker/test/db/memory-gating.test.ts` (index lines obey the room gate and
  containment; a private-room procedure is not offered in a shared room),
  `worker/test/db/memory-learned-recall.test.ts` (Remember descriptors as
  lines; `materialise` through `memory_read`), `prompt-budget.test.ts`
  (procedure slot filled).
- Docs: `docs/standards/agent-memories.md` → "Learned recall and admission"
  and "Context"; `docs/standards/disclosure-boundaries.md` → "The memory
  tools go through the same entry point" (add `memory_read`);
  `docs/standards/personal-assistant-tools.md` tool list.

Must not touch: the extraction (n3), outcome writers (n2), the view (n5).

## Rules

- **Which items become lines.** Thoughts of kind procedure/template/example
  whose `metadata.learning.state ∈ {candidate, active}`; Remember descriptors
  of those roles returned by `discover` in `production` mode (active only —
  candidates come from thoughts, which is deliberate; `discover` `mode:
  'canary'` is used only by the evaluation harness).
- **Structural filter.** `toolNames ∩ run toolset ≠ ∅`; a line with no tool
  names (a template or example) passes. No content inspection.
- **Floor and budget.** `similarity ≥ PROCEDURE_INDEX_FLOOR`; at most 3
  lines. The packer admits each complete line that fits the remaining section
  budget. An exception at the end of a condition travels with its descriptor.
- **Line format.** `- <descriptor> (applies: <applicability>) [memory <id>, candidate|active]`. A candidate line is literally
  marked so the model knows it is unverified; no other prose.
- **Dedupe.** A Remember descriptor whose record id maps to a thought already
  listed is skipped (`thoughtOfRecord`), as learned entries are today.
- **Automatic recall** takes lines only where the whole room may read the
  procedure's lineage (rule 3); `memory_search` on a person's own turn may
  return suspended items with their state shown, as the person asking.
- **`memory_read`** records `applied` once per (run, memory) and reports
  `use kind: applied` to Remember with `sourceSpans` = the read range; a
  second read in the same run is served from the first (no new row).

## Acceptance

- `test:memory-recall` (new focused script: the tests above, `DATABASE_URL`)
  proves: three fixtures with similarities 0.9/0.5/0.3 yield one line under a
  240-token budget and two under 900; a procedure naming `kb_document_compose`
  is not offered to a run without that tool; a suspended procedure is absent
  from automatic recall and present, marked, in `memory_search`; `memory_read`
  stamps the sink and writes `applied`; a private-room procedure never
  reaches a shared room's lines; the Remember stand-in's `materialise` is
  called with a byte budget and its `not_materialised` reasons surface as a
  tool error, never as empty text.
- `test:prompt-budget` still green with the procedure slot filled.
- Rule zero doorway: a `memory_read` call shows in the run's thought log as a
  tool line naming the memory; the Memories tab (n5) is the home.

## Docs

agent-memories.md: index lines, floor, filter, `memory_read`, candidates
from thoughts vs active from Remember. disclosure-boundaries.md: the third
memory tool.
