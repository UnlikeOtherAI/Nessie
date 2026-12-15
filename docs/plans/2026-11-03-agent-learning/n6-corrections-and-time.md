# n6 — Corrections, validity in time, and dependency invalidation

Repo: Nessie. Wave 2. Depends on n3 (extraction answers `supersedes`) and n5
(state mirror). Branch `claude/learning-n6-corrections`.

## Outcome

A fact a person corrects replaces the old one by identity, not by cosine
luck; a volatile fact carries when it was observed and from when it holds;
a historical question gets the value that held then; a procedure whose
precondition names a version is invalidated when that version changes. This
is catalogue categories TMP and DEP and pack fixture FX05.

## Ownership area

- `packages/schemas/src/memory.ts`: candidate gains `observedAt` (server-set,
  never from the model), `validFrom` (model, optional, ISO date — the model
  reads it from the conversation, which is its job), `replaces: thoughtId`
  as the explicit alias of `supersedes` for facts.
- `packages/memory/src/consolidation-filing.ts` (`decideMemoryMerge`: an
  explicit `supersedes` wins; similarity supersede unchanged otherwise;
  a superseded fact keeps `valid_until = successor.validFrom ?? observedAt`
  in metadata so an as-of read can answer).
- `worker/src/run/pa-tools/memory-tools.ts` (`memory_search` gains `asOf`
  date: returns the revision valid then, marked "superseded on …";
  automatic recall never uses it).
- `packages/memory/src/learning-lifecycle.ts`: event `dependency_changed`
  — when a procedure's `## Preconditions` names a tool whose catalogue
  descriptor revision changed (structural: `tool_catalog` descriptor
  revision in the run snapshot vs the evidence run's), the next run that
  would offer it marks it `candidate` again with reason "tool changed"; no
  model call.
- Remember: `revalidateAfter` set from `validFrom` + a kind default (facts
  90 days, procedures none) on admission.
- Tests: `worker/test/db/memory-corrections.test.ts` (new): "Call me Sam"
  then "Call me Alex now" yields one active card slot; a project exception
  with `validFrom` next month is not applied today; an as-of search returns
  the old value; a delayed old archive copy of a corrected fact does not
  resurrect it (dedupe sees the tombstone); a procedure whose tool descriptor
  revision changed is demoted. Pack FX05 adapted in n8 as NF-10.
- Docs: `docs/standards/agent-memories.md` (validity, as-of search),
  `disclosure-boundaries.md` → "Repeats and corrections" rewritten.

## Acceptance

`test:memory-corrections` green with `DATABASE_URL`; NF-10 passes TMP-01,
TMP-02, DEP-02 in the harness under the mock model; `test:local-memory`
still green.
