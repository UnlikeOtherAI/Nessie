# n1 — Context budget, caps, telemetry and the prompt-size gate

Repo: Nessie. Wave 0. Depends on nothing. Branch `claude/learning-n1-context-budget`.

## Outcome

Every run's memory section is bounded by one resolver, every section the
budget touches is measured per call, and a test fails when any section grows
past its ceiling. Nothing an agent can do today stops working; the only
visible change is that over-long learned entries and checkpoint notes are
shorter.

## Ownership area

May edit:

- `worker/src/run/execute/memory-budget.ts` (new): `memorySectionBudgetTokens`,
  `PROCEDURE_INDEX_FLOOR`, `THOUGHT_FLOOR`, `MEMORY_ENTRY_CHARS` (220),
  `PROCEDURE_INDEX_LINE_CHARS` (200), the memory adapters list.
- `worker/src/run/execute/memory.ts` (`buildMemoryContext`, `MAX_MEMORY_CONTEXT_LENGTH`
  moves to the new module), `worker/src/run/learned-memory.ts`
  (`buildLearnedContext` gains the per-entry cap and the budget),
  `worker/src/run/execute/run-setup.ts:237-238` (assembly through the packer).
- `worker/src/run/execute/run-timing-stages.ts` (`estimatePromptTokensByAdapter`),
  `worker/src/run/execute/prompt.ts` (adapter labels only),
  `worker/src/run/execute/provenanced-provider-input.ts` if the adapter
  vocabulary lives there.
- `worker/src/run/execute/run-stop.ts:55-78` (`generateCheckpointNote`: output
  cap), `worker/src/run/execute/checkpoint-note.ts`.
- `admin/src/components/features/usage/run-timing-presentation.ts` and its
  tests (new adapter rows in Timing).
- Tests: `worker/src/run/execute/prompt-budget.test.ts` (new),
  `worker/test/fixtures/prompt-budget.json` (new), `memory.test.ts`,
  `learned-memory.test.ts`, `run-timing-*.test.ts`.
- Docs: `docs/standards/tech-and-run-budgets.md` (the "A run opens with what
  the run before it opened with" bullet and the `promptTokensByAdapter`
  paragraph), `docs/standards/agent-memories.md` → "Context",
  `docs/testing/focused-gates.md` (new gate).

Must not touch: recall ranking, consolidation, the Memories tab, Remember
client, deep.agent pin (n4 switches the packer to `selectWithinBudget` after
the pin bump; n1 ships a local 30-line equivalent in `memory-budget.ts` with
the same signature so the swap is mechanical).

## Work

1. **Resolver.** `memorySectionBudgetTokens(window)` with the three tiers in
   [context-budget.md](context-budget.md); window comes from
   `context.run.modelContextWindowTokens ?? DEFAULT_CONTEXT_WINDOW_TOKENS`
   (`worker/src/run/context-window.ts`).
2. **Packer.** `packMemorySection({ cards, procedures, learned, thoughts, budgetTokens })`
   returns `{ text, kept: id[], omitted: id[], tokens }`; whole entries only;
   order cards → procedures → learned/thoughts by rank. Procedures are an
   empty list in n1 (n4 fills it); the slot exists so the gate test covers it.
3. **Caps.** Learned entries and discovered descriptors truncate at 220 chars
   (`truncateForContext`); card slots are counted. Checkpoint note generation
   passes `maxOutputTokens: 1_500` to its utility call and keeps the
   mechanical fallback's 4,000 chars; injection is unchanged.
4. **Telemetry.** Adapters `memory_cards`, `memory_procedures`,
   `memory_learned`, `memory_thoughts`, `todo_facts`, `admitted_checkpoint`
   are distinct in `estimatePromptTokensByAdapter`; `run.stages` carries
   them; the Timing section lists them under one "Memory" group with the
   budget tier beside the total.
5. **Omitted ids** are logged at debug level with the run id (no new table;
   n2's ledger row records `was_injected=false` for recalled-but-omitted
   thoughts, which `logRecalls` already supports).
6. **Gate test.** Four prompts through the real builders; ceilings per adapter
   in `prompt-budget.json`; a failing diff names the adapter and the delta.
   Also asserts: an 8,192-token window yields a 240-token memory block at
   most; a block whose every candidate is below the floor is absent.

## Acceptance

- `pnpm exec turbo run test:prompt-budget --filter=@nessie/worker` (new
  script: `prompt-budget.test.ts`, `memory.test.ts`, `learned-memory.test.ts`,
  `run-timing-stages.test.ts`) passes; `test:product-awareness` and
  `test:local-memory` (with `DATABASE_URL`) still pass.
- `prompt-budget.json` committed with ceilings equal to measured values + 5 %,
  and a comment line naming the 2026-09-28 audit baseline for the anchor.
- A platform operator opening Run details → Timing on a dev run sees the six
  rows; verified with the headless admin `test:ui` render test for
  `run-timing-presentation` (local, never CI).
- No change to any provider request order (`prompt-history.test.ts` green).

## Docs

`tech-and-run-budgets.md`: replace the sentence "The recall limit is the only
bound" (agent-memories.md → Context) with the resolver and the gate; add the
adapter list beside `promptTokensByAdapter`; add `test:prompt-budget` to
focused-gates.md under "Runs, budgets and recovery".
