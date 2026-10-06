# Explicit goals

A goal is an explicitly requested assignment on an existing OutcomeJob or
AgentTicketWork. Ordinary jobs and ordinary messages do not enable continuation.
`goalMetadata` stores immutable, redacted specification revisions and their exact
UTF-8 hash, evidence, suspension, cursor and original root identity. Owner status
remains authoritative. Goal state is derived by `goalView`; it is never a second
status column. An unfinished conversation goal includes paused and blocked work.

Goal scope does not grant tools, approve configured teams or copy UOA identity.
The requester and selected-team read rules apply on every lookup. Source lineage
is retained and current source access is rechecked before assignment admission.
An amendment requires a new authenticated source turn and advances the revision;
old revisions remain immutable. It never replenishes execution allowance.

Customer credit limits remain UOA-owned. Technical allowances live on the root
Run and are independent of customer credits. Each provider invocation reserves
its bounded input, output, call and execution allowance under the owner and root
locks before dispatch. Settled and outstanding reservations both consume the
cap. Unknown dispatch outcomes retain liability and block new spending until
reconciled. Confirmed non-dispatch releases capacity; stopping does not pretend
that in-flight work was unused. Unknown pricing is not zero spend.

Completion names every required criterion and a persisted answer, verified
artifact or successful tool receipt. Unresolved required waits prohibit closure.
The ordinary `finishOutcomeJob` path refuses goal-mode jobs so it cannot cancel
access waits to manufacture success. No file is required for a text deliverable.
The structural no-progress limit is two consecutive turns with no tool call,
admitted state change or registered wait; it needs explicit user direction to
resume. It is not a semantic judgement about the answer.

The conversation owns the compact card and Pause/Resume/Stop controls; the
composer is the Set goal doorway. Ticket work uses its existing project actor
and standing authority. Board review parking means waiting for review, while a
user pause is a distinct suspension. Reopening a completed ticket is a new
bounded assignment, never an implicit resurrection or reset of unfinished work.

The accepted contract and runtime acceptance cases are in
[the implementation plan](../plans/2026-10-07-goals-context-and-learning.md).
Structural tests, rendered flows and real-model evaluations have separate proof
requirements; source implementation alone does not prove provider economics.
