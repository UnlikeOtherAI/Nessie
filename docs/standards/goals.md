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

Customer credit limits remain UOA-owned. Optional technical allowances live on the root
Run and are independent of customer credits. New roots have no automatic caps;
only explicitly configured dimensions are bounded. Each provider invocation reserves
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

The Set goal composer action marks the exact authenticated human source
message. An idempotent send retry retains that marker; reusing its send key
with a different intent or another human/agent source is refused. The worker
checks the persisted message
and physical Run, then offers the existing `create_goal` operation immediately.
Before that tool binds the Run to a Goal, only catalogue inspection and
`create_goal` can dispatch; other tools receive `GOAL_SETUP_REQUIRED` without
an external effect or allowance reservation. Mixed pending-message drains and
restart/continuation/delegation of an unbound marked source fail with a clear
request to use Set goal again. A same-run crash replay keeps the gate, while a
run already bound to its Goal resumes through the normal owner admission.
Ordinary natural-language requests may still become goals through the model's
existing tool path; a text heuristic never creates this marker.

The accepted contract and runtime acceptance cases are in
[the implementation plan](../plans/2026-10-07-goals-context-and-learning.md).
Structural tests, rendered flows and real-model evaluations have separate proof
requirements; source implementation alone does not prove provider economics.

## Integration boundaries

`create_goal`, `get_goal` and `update_goal` are the model-facing tool contract.
The model can report completion/blockers/waits only; user controls and admitted
source revisions own pause, resume, replacement and amendments. The API lives
at `/api/goals/:kind/:id`; responses carry no financial telemetry. The existing
conversation WebSocket update invalidates entitled Goal and OutcomeJob reads.
The UI uses no polling for goal state. Existing non-goal ticket polling is
outside this lifecycle change.

`goal.dispatch` is an event on the existing Postgres queue, not a second queue.
A durable completion follow-up settles the progress cursor and emits one wake.
The dispatcher claims the existing thread slot, checks pending human input and
committed suspension, inserts Run/Task/run.execute and advances the cursor in
one transaction. Cursor/revision keys deduplicate replay. Paused/blocked work
owns the unfinished thread until explicitly stopped or completed.

Pre-inference callbacks return configured `maxOutputTokens` and `maxActiveMs`
bounds when present; the inference adapter enforces a returned output bound
and abort deadline. Omitted dimensions install no cumulative technical cap. Helpers use `child:true` to retain a small parent
completion reserve. `reserveGoalToolCall` runs at the effect dispatch boundary
and counts a tool call once by physical run/call identity. These are technical
limits, never a promise of an exact dollar ceiling. Missing authoritative usage
or provider overruns remain unknown liability, with the greater observed usage
retained. A stopped invocation may settle but never renew its allowance.

Original admitted request bytes survive every amendment. Lookup returns ordered
`admittedBlocks` with independent hashes and live source lineage, alongside the
effective current specification. Every retained block is checked before inference.
A human question runs as ordinary conversation; its durable completion wakes the
existing owner without granting that question an implicit assignment. Goal
checkpoint continuation goes through the same owner dispatcher and existing
checkpoint claim, fencing the ordinary automatic continuation bypass.

Focused contract checks run through `turbo run test:goals` for schemas and
team-admin, with `DATABASE_URL` exported.

Goal ticket wakes and helpers capture the existing UOA billing origin by the
validated root Run identity; mismatched team/project origins do not produce a
commercial admission snapshot. No goal code settles customer credit locally.
`test:e2e:goals` exercises the shared controls headlessly at desktop/phone widths
and records screenshots. Its fixture proves rendering and typed requests;
database lifecycle checks separately prove persisted revisions and revocation.

The owner freezes its validated Run admission payload at explicit activation,
including the existing actor and credit-budget intent. Continuation reads that
canonical owner record, so queue retention cannot erase authorization. A busy
thread or pending human turn retries through the existing durable queue.
Inference output/time envelopes shrink to available root capacity. Children
retain parent completion capacity in tokens, calls, active time and tool calls.
An exhausted or unknown allowance commits budget suspension after rolling back
an attempted reservation; Stop/settlement remain available.

Card, approval and helper continuations use `admitGoalResume` at their existing
claim boundary, before delegation and thread locks. It carries the current
revision/root onto the existing continuation and clears only the exact durable
resolved dependency. User pause, budget suspension and cancellation remain
stronger controls. Generic Restart cannot renew goal work. Completion evidence
rechecks its producer's current disclosure authority and waits for undelivered
required delegations as well as active/waiting runs.

Terminal ticket goals reuse `endTicketWork` and the existing session release,
clock, reminder, queue-position and audit teardown. Their explicit completion
and stop reasons extend the shared vocabulary; no parallel ticket teardown is
introduced. Completed conversation goals record the owning job completion time.

Ordinary delegated work and goals share `reserveRootInference`,
`settleRootInference` and `reserveRootToolCall`; the goal names refer to that
same implementation. No Goal is assigned to ordinary chat or helpers. The
ordinary root's existing Run stores its configured optional limits and known
prior usage once. Missing prior usage refuses admission; later callers cannot
raise the captured limits. UOA retains all financial authority.

A final shared-root cap denial during model or tool admission takes the existing run
budget-stop path for ordinary chat and explicit Goals: it saves a mechanical
checkpoint, records `run.budget_exhausted` with `root_allowance`, and tells the
person that work cannot continue under that same allowance. It does not spend
another model call on the checkpoint note or enqueue a continuation that would
immediately fail again. Unknown execution usage remains a distinct, fail-closed
state requiring reconciliation, never an exhausted-cap notice.

Explicit first Goal admission preserves every prior root reservation and unknown
liability under the same root lock; it cannot erase spending by adopting an
ordinary run. Amendments and Resume never replace that captured allowance.
Consuming helper runs carry only the budget root. Completion and Pause/Stop
scope those descendants by the actual shared root, including helpers spawned
from later continuations, while direct owner controls stay on the lead run.

A person can request an amendment in the owning conversation. The explicit goal tool admits only the current interactive human request, retains every prior assignment block, and never renews the root allowance. Amendment cooperatively pauses obsolete running turns and cancels their pending turns; the existing goal continuation queue resumes the latest revision after the thread slot is released. Child-only capacity refusal preserves the reserved parent completion capacity.

Inherited worker lookup uses the persisted exact delegation and parent/root binding. It compares the current actor, read-as subject and selected team, then revalidates the canonical owner admission with the caller’s current UOA identity. This read-only lookup never makes the child a goal owner.

An authorized amendment cancels obsolete helper assignments through the existing delegation cancellation service, scoped by their actual parent goal root. Their cards, approvals and pending child runs close through that same path; old helper waits cannot keep the revised goal parked forever.

Focused verification uses `DATABASE_URL=… pnpm exec turbo run test:goals --filter=@nessie/schemas --filter=@nessie/team-admin --filter=@nessie/worker --concurrency=2`; it includes the existing run-stop, continuation and delegation thought-log paths. The headless control fixture is `pnpm --filter @nessie/admin test:e2e:goals` and does not claim real-provider or authenticated-stack proof.

`initializeRootBudget` captures a caller-proven usage baseline under the same root lock before setup utility or tool effects. It persists no dummy inference reservation and never replaces an existing allowance; late or resumed uninitialized roots need authoritative prior usage rather than an assumed zero.

Goal Stop uses the same canonical delegation cancellation scope for both conversation and ticket owners, including helpers first spawned from a later continuation.

The existing conversation card and ticket goal controls show the latest admitted objective after amendment; the original assignment remains frozen in the durable revision history.

Assignment lookup validates both the exact byte hash and the effective specification against the specification inside those admitted bytes. A separately altered criterion/objective cannot become an admitted requirement.

Pause does not clear a spent or unknown allowance. Resume checks the same root blocker under the owner lock and controls show why it remains unavailable.

The shared owner service requires an actual human actor for user control mode. Agent actors may report completion or dependencies in model mode; they cannot call a user-mode helper to gain control authority.

Explicit Goal activation requires the existing root to have an authoritative technical usage baseline. A historical uninitialized run is refused before owner creation; it cannot become a zero-usage root by activating goal mode. Fresh run admission initializes this same root before setup effects.

An additive migration widens the existing ticket terminal-reason and executor session-close constraints for goal completion/stop, preserving their live-versus-ended invariants. Existing committed migrations remain unchanged.

Goal Resume invokes the shared run resumer for completed, explicitly paused helper checkpoints only. It retains the delegation, model and principal, claims the original checkpoint once, and does not resolve a waiting input or approval dependency. A persisted regression exercises this through the owning Goal control.

Resolving a connector access wait separately verifies the blocked run's channel
inside the selected team through its project's canonical ownership predicate,
including system homes. That verified team is passed explicitly to the live MCP
scope check. Current team membership and the exact current tool grant are both
required; sibling-team access or a grant alone cannot consume the checkpoint.

Provider and tool execution share the same cumulative root active-time allowance. Tool admission returns a bounded timeout and uses the existing effect receipt identity; authoritative completion settles measured active time even during pause. Replayed receipts add no time. Orchestration waits reserve a tool call but no active time, so nested provider/tool work is counted once. Outstanding reservations can temporarily hold capacity without permanently suspending the owner; unknown effects retain their full liability. Fresh ordinary-root initialization also pins the same root identity before any setup effects.

A repeated tool reservation is an identity collision, not proof of a cached effect. The canonical effect ledger returns confirmed cached receipts before execution; a replay that reaches the execution boundary must fail closed and cannot execute with a zero timeout.

A technical root identity alone never enables Goal lifecycle behavior. Ordinary runs and helpers share technical metering while retaining their existing continuation path; only a physical run with an explicit Goal owner uses the Goal continuation dispatcher.

The owner lock gives a human Pause precedence over a concurrent model completion or blocker report. A model cannot replace that pause with a terminal or waiting state; the person must Resume or Stop.

The existing ordinary auto-continuation preserves the authoritative technical root from its stopped Run record. It cannot reset the allowance by creating a fresh physical run and does not copy Goal ownership. Legacy missing root pins point at the existing stopped/delegation root, where authoritative baseline rules still apply.

An ordinary auto-continuation job queued before Goal activation is refused once its stopped Run has an explicit Goal owner. The existing Goal dispatcher remains the sole claimant of that checkpoint.

`inheritRunContextFields` is the shared typed projection for physical continuations: technical root, immutable context policy pins and actual provider/model/subscription/local binding pins come from the admitted source Run. It copies no Goal owner, human credential or second identity record.

Inference admission refusals retain one sanitized `inferenceAllowanceDenial` snapshot
on the existing private root Run diagnostic column: observed token limit and usage,
next input bound, requested output bound, minimum completion reserve, code and
observation time. Recording it takes the same root lock and preserves current
usage and limits; diagnostic storage failure cannot replace the original refusal.
Member notices identify a next request which cannot fit the remaining token
allowance without exposing root identifiers or
technical telemetry. Replies do not replenish that captured root. Compaction uses
the existing paid utility admission; it cannot bypass a root reservation refusal.

Goal limits may specify any subset of positive finite dimensions. Omitted limits
preserve captured dimensions and all prior/unknown reservations; supplied limits
may tighten but never widen them. Activation also preserves root `createdAt`, so
an existing finite wall-clock cap cannot renew. New uncapped roots still use the
same live owner/root locks, continuation identity, authoritative usage settlement,
cancellation and pause admission. Disposable helper/classifier/tool deadlines
remain per-operation bounds rather than automatic cumulative Goal defaults.
