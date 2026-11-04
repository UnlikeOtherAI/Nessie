# n5 — Lifecycle mirror, the Reliable switch, state and evidence in the Memories tab

Repo: Nessie. Wave 1. Depends on r1 (shared `lifecycle.ts`), n2 (counters,
outcomes) and n4 (`applied`). Branch `claude/learning-n5-memories-view`.

## Outcome

A procedure's state is one field on the thought, moved by one shared rule:
Remember's receipts when connected, Nessie's own call of the same rule when
not. A person sees the state and the evidence in the Memories tab and can
override it with one switch. Rule zero: the home is the Memories tab; the
doorway from a run is the `memory_read` tool line in its thought log.

## Ownership area

May edit:

- `packages/memory/src/learning-lifecycle.ts` (new): `applyLearningEvent(thought, event)`
  calling `@remember-ninja/learning`'s `learningTransition`; writes
  `metadata.learning.state`, `stateReason`, `stateAt`; events `outcome`,
  `personDecision`, `corrected`, `forgotten`, `remember_receipt`.
- `packages/memory/src/recalls.ts` (`recordRecallOutcome` calls
  `applyLearningEvent` for procedure/template/example thoughts in the same
  transaction), `worker/src/run/memory-admission.ts` (receipt state mirror),
  `worker/src/run/learned-memory.ts` (`use` response state mirror).
- `api/src/services/agent-memories.ts` (list/inspect projections gain
  `learning: { state, stateReason, applied, passed, failed, lastAppliedRunId }`;
  new `setAgentMemoryReliable(revisionOrThoughtId, reliable: boolean)`
  behind `memoryCohortWritable`; connected → Remember `activate` /
  `suspend`, not connected → local `personDecision`), `api/src/routes/agent-memories.ts`
  (`PUT …/memories/:id/reliable`).
- `admin/src/components/features/agents/AgentLearningPane.tsx` and its row,
  detail and query-key modules: a state chip (Candidate / Reliable /
  Suspended / Rejected), an evidence line ("Applied in 3 runs · 2 passed ·
  1 failed"), the **Reliable** switch on inspect for procedure/template/example
  only, saved when pressed (design-system rule), greyed with the reason for
  readers without Save authority; the list's existing filters unchanged.
- `admin/src/locales/*/…json` for the seven locales (`pnpm lint:translations`).
- Tests: `api/test/agent-memories-routes.test.ts` (reliable route through the
  stub, both connected and not), `api/test/agent-memories-forget-db.test.ts`
  (forget on a suspended procedure), `packages/memory/test/learning-lifecycle.test.ts`,
  `admin/test/agent-learning-pane-*.test.ts` (render, local), headless
  `test:e2e:agent-memories` extended with state and switch captures.
- Docs: `docs/standards/agent-memories.md` → "What a person can do" (the
  switch), new "States"; `docs/testing/focused-gates.md`.

Must not touch: extraction, recall selection, the Remember API.

## The rule (lives in r1's `lifecycle.ts`; restated here for the implementer)

| From | Event | To |
| --- | --- | --- |
| — | admitted procedure with complete manifest (Remember) | `provisional` (shown as Candidate) |
| — | admitted anything else widenable | `candidate` |
| candidate / provisional | second `pass` outcome from a distinct later run, zero `fail`, risk ≠ `consequential_write` | `active` |
| candidate / provisional | any `fail` outcome, or person switch off | `rejected` |
| active | any `fail` outcome | `suspended` (reason recorded) |
| active | person switch off | `suspended` |
| suspended / rejected | person switch on | `active` |
| any | corrected (new draft revision) | the draft starts at `candidate`; the old revision keeps its state |
| any | forgotten | `tombstoned` |

`ACTIVATION_PASSED_USES = 2`; distinct run ids; a `consequential_write`
procedure keeps Remember's trial path and the switch is disabled with that
reason.

## Acceptance

- `test:local-memory` and `test:remember-protocol` (with `DATABASE_URL`) extended
  and green: two passes activate; one fail suspends and the reason reads
  "Failed in run …"; the switch writes `activate`/`suspend` to the stand-in
  when connected and only the thought when not; a reader without Save
  authority gets the control disabled with the reason; a tombstoned record
  shows nowhere.
- `pnpm --filter @nessie/admin test:e2e:agent-memories` (local, headless)
  captures desktop and phone: list with chips, inspect with evidence and the
  switch, disabled state, suspended row. Screenshots to the external
  `AGENT_MEMORY_EVIDENCE` directory.
- `pnpm lint:translations` green.

## Docs

agent-memories.md: the state table, the switch and who may press it, the
evidence line; focused-gates.md: the extended journeys.
