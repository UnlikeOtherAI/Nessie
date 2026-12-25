# Context budget design

The memory section of a run's prompt is one bounded block, sized by the
model's window, filled by score, allowed to be empty, measured per call, and
gated in tests so it cannot creep. Everything larger is read on demand.

## What counts against the budget

The block that `buildModelPrompt` labels `memory` (`worker/src/run/execute/prompt.ts`,
assembled in `run-setup.ts:237-238` from `buildMemoryContext` and
`buildLearnedContext`), in this order:

1. **Card slots** — the four how-to-treat-me lines. Always included, counted.
2. **Procedure index lines** — one line per offered procedure, template or
   example: `- <descriptor> (applies: <applicability>) [memory <id>, <state>]`,
   at most three. The packer charges the full descriptor, applicability and
   reference to the section. If the line exceeds the remaining space it is omitted.
3. **Learned entries** — Remember card entries and discovered memories,
   ≤ 220 chars each (today uncapped).
4. **Recalled thoughts** — at most five ranked thoughts, each with its memory reference.
   In a managed prompt each thought is a separate block labelled `Memory:`.
   Selection first prices the compact 220-character preview and reference together.
   After selection, a complete fact of at most 220 characters can use spare section
   space for its reference. Both prompt formats must fit. Procedure pointers retain
   their compact preview. Additional text never displaces an admitted memory.

Not counted here, bounded elsewhere: the checkpoint note (n1 caps its
generator at 1,500 output tokens), the skill index and always-loaded skills
(existing budgets), to-do facts (existing limits; n1 adds them to telemetry so
their size is visible).

## The budget resolver

One function, `memorySectionBudgetTokens(modelContextWindowTokens)` in
`worker/src/run/execute/memory-budget.ts` (new, n1), the same window the run
already carries (`context.run.modelContextWindowTokens`, which a local lane
sets from `numCtx`, `run-funding-admission.ts:71`):

| Window | Budget | Roughly |
| --- | --- | --- |
| ≤ 32,768 tokens (8k–32k local models) | 240 tokens | 4 lines |
| ≤ 98,304 tokens | 480 tokens | 8 lines |
| larger | 900 tokens | 15 lines |

Tiers, not a ratio, so the number a person reads in Timing is one of three.
Initial values; the evaluation (evals.md, RET-01, SML-02, FX10 cost control)
moves them. The budget is a cap on injection, not on storage, recall depth or
how far the agent may read — the owner's refinement of 2026-10-02 stands.

## Selection: applicability, scope, and choosing nothing

Selection runs after the one gate (`resolveAccessibleScopes` and the lineage
gate in `memory-lineage.ts`) and takes what the gate admitted, in this order:

1. Card slots.
2. Procedure index lines, only when **all** hold: the item's state is `active`
   or `candidate` (never `suspended`/`rejected`); its `toolNames` intersect
   the run's resolved toolset (a structural fact, `resolveAgentTools`);
   its semantic similarity ≥ `PROCEDURE_INDEX_FLOOR` (initial 0.45, one
   constant in `memory-budget.ts`); it fits the remaining budget whole.
3. Learned entries and thoughts by fused rank, whole entries only, until the
   budget is spent; a thought below `THOUGHT_FLOOR` (initial: none; the
   evaluation decides) is dropped.

The block may therefore be empty, and an empty block renders nothing — the
research's "choose nothing" without a model call. The selection helper is
deep.agent's `selectWithinBudget` (d1), a pure whole-record greedy packer that
reports what it omitted, so the omitted ids can be logged.

## Pull on demand, not auto-injection

- `memory_read(memoryId)` (n4) returns one record whole — the procedure body
  with its seven sections — bounded at 4,000 chars with `nextOffset`, stamps
  the sink, and records `applied` in the recall ledger. Index lines say "read
  before applying".
- `memory_search` (exists) for deeper recall as the person asking.
- `message_history` / `message_search` / `history_lookup` for raw history —
  the raw-history baseline the evaluation compares against.
- `skill_read` for platform skills; `kb_page_read` for documents.

The model judges applicability from the index line and reads when it fits;
no second model call selects for it.

## Compaction and resume

- The memory block is a `system` message after the conversation, which
  `runContextCompaction` keeps in place (system and pinned groups are never
  split or dropped). It survives compaction unchanged.
- A procedure read through `memory_read` is a tool result and may be pruned or
  folded into the compaction note like any result. The note's `## Sources`
  keeps the memory id (n4 adds it to `collectSourceUrls`' inputs), so the
  model re-reads on demand after compaction instead of carrying the body.
- A checkpoint note (pause, suspension) lists applied memory ids under
  `## Sources`; the continuation's `applied` record carries over because the
  recall ledger row is keyed by the original run and the continuation's own
  read writes its own row.
- Crash resume restores the transcript; nothing is re-selected.

## Small models and frontier models: one mechanism

The same resolver, format and tools serve both. What differs is only what the
window tiers give them and the procedure body format (n3): exact tool-call
templates with parameter slots and explicit stop conditions, which a 4–8B
model follows better than prose, and which a frontier model reads as a
compact example. n9 measures whether this holds (SML-01, SML-02, XMD-02); if
it does not, the fix is the format, never a second code path.

## Measurement and the gate against creep

**Runtime.** `promptTokensByAdapter` (`run-timing-stages.ts:76-87`) gains
distinct adapters `memory_cards`, `memory_procedures`, `memory_learned`,
`memory_thoughts`, `todo_facts` and `admitted_checkpoint` — one label per
section the budget touches — so the Timing section of Run details shows them
per call, and the evaluation reads them from `run.stages`.

**Tests.** `worker/src/run/execute/prompt-budget.test.ts` (n1) renders four
representative prompts through the real `buildModelPrompt` and
`withProductAwareness` — a team agent in a room, a Personal Assistant DM, a
local 8,192-token model, a generic worker — with fixed fixtures (five
thoughts, three procedures, a card, the default catalogue), and compares
`estimatePromptTokensByAdapter` against ceilings in
`worker/test/fixtures/prompt-budget.json`. A ceiling is raised only by editing
that file in the same PR, which makes growth reviewable. The memory section's
ceiling equals the resolver's tier for that window; the test also asserts the
block is empty when every candidate is below the floor.

**Remember.** `materialise`'s `maxTokens` is UTF-8 bytes of the revision JSON
including the instruction-dependency closure (`learning-recall.ts:48-49`).
r1 adds `estimatedBytes` beside `estimatedTokens = ceil(bytes / 4)`; Nessie
passes `maxTokens` as bytes computed from its 4,000-char read bound.
