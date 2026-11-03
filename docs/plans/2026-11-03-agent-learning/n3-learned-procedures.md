# n3 — Learned procedures: capture, format, admission

Repo: Nessie. Wave 1. Depends on r1 (shared `procedure-format.ts` and
`lifecycle.ts` in `@remember-ninja/learning`, pinned by the orchestrator) and
n2 (outcome evidence on the episode). Branch `claude/learning-n3-procedures`.

## Outcome

After a run that did real work, the one consolidation call may propose a
procedure, template or example in the seven-section format, with parameter
slots and exact tool-call templates, pointing at the run and its tool calls
as evidence. It is filed as a `candidate` and, when Remember is connected,
admitted as a `procedure` revision with a complete manifest.

## Ownership area

May edit:

- `worker/src/run/memory-candidate-extraction.ts` (`BASE_INSTRUCTION`,
  `CANDIDATE_SCHEMA`, `LIMITS`, `FIXED_INSTRUCTIONS`), keeping the fixed half
  identical across calls of a kind for provider caching.
- `packages/schemas/src/memory.ts` (`MemoryConsolidationCandidateSchema`:
  `applicability` ≤ 400, `uncertainty` 0–1, `supersedes: thoughtId[]`,
  `procedure` object for the three widenable kinds, `provenance:
  observed | explicitly-confirmed | inferred`; `content` ≤ 1,600 for those
  kinds, 320 for the rest).
- `packages/memory/src/consolidate.ts`, `consolidation-candidates.ts`
  (the run's tool calls — names, argument keys, outcome codes, never full
  arguments — enter the extraction input as structural evidence),
  `consolidation-filing.ts` (`isWidenableKind` unchanged; the generalised
  text must also pass `validateProcedureMarkdown`),
  `consolidation-writes.ts` (`metadata.learning` written; `toolNames` from
  the evidence run's `ToolCall` rows, never from the model).
- `packages/memory/src/remember/client.ts` (admission body: `descriptor`,
  `applicability`, `manifest`, `evidence[]` with `kind: run_event | tool_call`),
  `worker/src/run/memory-admission.ts` (procedures admitted with the manifest;
  the receipt's state mirrored to `metadata.learning.state`).
- `packages/memory/src/learning-record.ts` (new): the thought ↔ revision ↔
  learned-document mapping in one place (`learningMetadataOf`,
  `toRememberAdmission`, `toLearningDocument`).
- Tests: `packages/memory/test/consolidation-filing.test.ts`,
  `worker/test/db/memory-capture.test.ts`, `worker/src/run/memory-candidate-extraction.test.ts`,
  `worker/test/db/memory-learned-recall.test.ts` (admission with manifest
  against `remember-fixture.ts`, which r1's package lets validate the manifest
  with the real `validateProcedureMarkdown`).
- Docs: `docs/standards/agent-memories.md` (new section "Learned procedures"),
  `docs/standards/disclosure-boundaries.md` → "Learning after a run"
  (widening now also requires a valid procedure body).

Must not touch: recall/selection (n4), the Memories tab (n5), outcome
writes (n2).

## The procedure body

Markdown, seven headings in Remember's anchor order
(`packages/api/src/learning/learning-admission.ts:12` today, moved to the
shared `procedure-format.ts` by r1): `## Applicability`, `## Inputs`,
`## Preconditions`, `## Steps`, `## Completion checks`, `## Recovery`,
`## Evidence and limitations`. Rules the extraction prompt states and
`validateProcedureMarkdown` enforces:

- Inputs are named slots (`{packet_id}`), never values copied from the run
  (the existing `mentionsPrivateSource` check still applies to team
  widening; for the private copy, ids from the run are allowed only inside
  `## Evidence and limitations`).
- Each step is one line, naming a tool the run actually called
  (`toolNames ⊆ ToolCall names of the evidence run`, checked structurally) with
  an argument template using the slots, and the expected observation.
- Preconditions name what must be true before step 1 (a version, a role, a
  response field); Recovery names the stop condition and what to do when an
  expected observation is missing. One sentence each; a procedure body over
  1,600 chars is refused by the schema, not truncated.
- `descriptor` (≤ 200 chars, what it does) and `applicability` (≤ 400 chars,
  when it applies and when it does not) are separate fields and are what the
  index line (n4) shows.

Templates and examples use the same headings with Steps as the template body;
the validator requires only Applicability, Steps and Evidence for them.

## Extraction changes (still one call)

- Input adds `existing`: the ids, kinds and descriptors of the memories this
  run was shown (from the recall ledger, n2) — so the model can answer
  `supersedes: [id]` or return nothing when the lesson is already known.
  Output adds `supersedes`, `uncertainty`, `provenance`.
- `LIMITS.candidates` stays 4; at most one procedure per run.
- A procedure candidate is filed `metadata.learning.state = 'candidate'`
  through the shared `lifecycle.ts` initial state; Remember's `admit` returns
  `provisional` for a complete manifest, which the receipt mirrors.
- Dedup/supersede: an exact `supersedes` id wins over the 0.85 similarity
  rule; the superseded thought gets `superseded_by` as today.

## Acceptance

- `test:memory-capture` (new focused script over the files above, with
  `DATABASE_URL`) proves: a scripted extraction answer with a valid body is
  filed as a candidate with `toolNames` taken from the run's `ToolCall` rows;
  a body naming a tool the run never called is refused with a logged reason;
  a body over 1,600 chars is refused; team widening of a procedure requires
  the generalised text to validate; `supersedes` by id retires the named
  thought; admission to the stand-in carries the manifest and the state comes
  back `provisional`.
- `pnpm lint:translations` unaffected (no UI strings).
- The eight pack fixtures' learning episodes (n8) each yield a procedure
  candidate under the mock-LLM scripted extraction — the scripted answers are
  the fixtures' private reference lessons, so this proves the pipeline, not
  the model.

## Docs

agent-memories.md "Learned procedures": the format, the structural checks,
the states; a pointer to this plan for evidence rules.
