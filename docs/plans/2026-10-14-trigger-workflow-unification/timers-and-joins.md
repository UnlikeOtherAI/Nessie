# Scheduled timers and multiple triggers feeding shared steps

User requirement: use the schedule trigger for scheduled timers, and allow
multiple timer/event triggers to join into the same next steps. This is part
of the target, not a deferred general-DAG feature. See [the overview](overview.md).

## What exists today

`WorkflowInstallation` already has multiple `AgentTrigger` records
([schema](../../../api/prisma/schema.prisma#L5875)). Several schedules or event
triggers can target the same installed workflow. Each fire is independently
admitted with its delivery and overlap policy; this is not a correlated join
of several inputs into one workflow step.

The [schedule dispatcher](../../../worker/src/control/trigger-scheduler.ts#L32)
claims scheduled/interval triggers using database leases and `SKIP LOCKED`.
Occurrences dedupe by trigger and due timestamp. It already dispatches
workflow targets. One-off schedule configuration exists, as do cron/timezone,
interval and end-date fields ([trigger config](../../../packages/schemas/src/trigger-configs.ts#L48)).

Conversation/ticket reminders are **not** schedule-trigger instances today.
The same [worker tick](../../../worker/src/worker-sweeps.ts#L103) also sweeps
separate `AgentReminder` rows through
[agent-reminder-fire](../../../worker/src/control/agent-reminder-fire.ts#L18).
Sharing a polling tick is not a unified scheduling contract. Ticket quiet
wakes are retired despite remaining schema/config vocabulary:
[the current standard](../../standards/ticket-work-reminders.md) and
[idle-work test](../../../worker/test/db/ticket-work-sweep.test.ts#L56) explicitly
exclude them. The ticket sweep performs recovery, not timed progress wakes.
Goal progression is also completion-driven, not a recurring timer.

The workflow graph currently executes a list with classifier paths; those
paths do not join. It has no general wait-for-event/all-inputs contract.
The [classifier standard](../../standards/workflow-classifier.md) describes
that current limitation; this proposal adds the requested bounded convergence.

## Three distinct user choices

| Choice | Example | Execution rule |
| --- | --- | --- |
| Any trigger starts the shared steps | Incoming Clients message **or** scheduled inbox sweep → process eligible work. | Every admitted occurrence can start one activation. Same source work reached through either route uses one business dedupe key. Overlap/coalescing remains explicit. |
| First matching signal continues waiting work | Customer reply **or** two-hour timer → the same next decision/action step, with the winning signal. | A correlated wait consumes one winner and advances once. A later signal is recorded as late, not a second continuation. |
| All required inputs continue waiting work | Attachment processing complete **and** authorized approval → send preparation. | One occurrence per named input slot for the same correlation/generation. Advance once when all required slots are satisfied; configured timeout produces its own outcome. |

These do not require an LLM to coordinate. Interpretation of message meaning,
when needed, occurs in a classifier step before a typed outcome reaches the
join. A raw customer saying “approved” is not an authorization signal.

The first case is merge/fan-in to a reusable procedure, not “wait for all
triggers forever”. An all-input join requires an explicit owner, correlation
key and deadline/window. Unrelated customers, work items or schedule cycles
must never satisfy each other's waits.

Current delivery deduplication is only `(triggerId, dedupeKey)`. It cannot
deduplicate one customer message reached through two different triggers.
Add a durable activation-level unique claim on installation plus explicit
business scope/canonical source-work key. Link every contributing delivery
to that activation receipt. For example, email push and a scheduled sweep
selecting the same canonical message share its message-and-operation key;
the domain adapter defines it structurally, never from prompt text. An
explicit fresh replay gets a separately authorized replay generation. Do not
include a routine workflow edit in that key and accidentally repeat old
effects. Separately configured observational installations may intentionally
create separate activations, while the final conversation reply claim still
prevents competing sends.

## One scheduler owns product time

Use the existing schedule/interval trigger contract and claiming machinery
for both recurring root schedules and one-off workflow timers. A workflow
wait creates a durable scheduled occurrence bound to its run/step/wait
generation. It delivers a typed `timer.due` signal through the same trigger
delivery path rather than directly calling an agent.

Refactor the existing scheduler to accept a typed target: start an installed
workflow or signal an exact waiting workflow instance. Persist due time,
occurrence identity, authority reference, owner and lifecycle. A product
reminder may retain its domain record for user controls/history, but it no
longer owns independent due-time dispatch. Avoid a user-visible schedule row
for every internal retry; occurrence records are execution state, not another
schedule editor.

Migrate existing conversation/ticket `check_back_in` and configurable business
deadlines to these occurrences. Preserve reminder authority (including
agent-only/no-effective-user reminders), conversation limits, ticket reminder
replacement, cancellation and existing
work identity. Do not turn every infrastructure timeout into a user workflow:
queue leases, heartbeats, HTTP timeouts, provider watchdogs and retry backoff
remain protected runtime mechanics.
Do not resurrect retired automatic ticket quiet wakes or per-ticket wake caps.

Specify clock behavior: recurring cron keeps its IANA timezone and tested DST
rules; elapsed waits use persisted UTC deadlines. Preserve existing cadence
unless a migration explicitly defines an equivalent change. Missed recurring
occurrences need a declared skip/coalesce/bounded-catch-up policy; an elapsed
wait must deliver its overdue signal after recovery, once. Pausing a timer,
stopping its owning work and changing a future schedule have distinct state
transitions, with generation fencing against stale queued occurrences.

Current schedule math also differs by kind: cron advances from the previous
nominal occurrence and can catch up one at a time; intervals advance from the
later of the prior instant and now, skipping backlog
([scheduling](../../../packages/runtime/src/scheduling.ts#L105)). Make that
choice explicit; do not accidentally change existing saved schedules in the
name of unification.

## Minimal durable join contract

Extend the current graph schema with named trigger input bindings and bounded
join/wait descriptors. Reuse current ordered steps inside a branch; shared
next steps have one stored definition rather than duplicated copies of each
path. The UI must render that actual contract and allow multiple inputs to
connect to the same continuation. No hidden runner-only join semantics.

A durable join instance records the pinned workflow version, target step,
root activation, compatible authority/source scope, correlation key,
generation, expected slots, mode (`any`/`all`), deadline and consumed receipt
IDs. A unique claim over `(instance, targetStep, generation)` owns continuation;
slot/event receipt uniqueness prevents duplicate contribution. Use a short
transaction for receipt insertion, join evaluation and next-step enqueue.

Keep a signal receipt if it arrives before the waiting step is installed;
activation binds only eligible receipts from the correct generation/window.
Repeated signals cannot satisfy multiple required slots unless the definition
explicitly names that relationship. Timeouts settle incomplete all-input
joins visibly; retries cannot replay an old successful join. Repetition
requires a new explicit generation, not clearing previous receipts.

For reply-versus-timeout, use durable admitted-signal order as the default
winner rule, with an atomic claim at the wait. Document that provider event
time is not a globally ordered clock. If a domain requires precedence for a
reply received by a deadline, decide it from its canonical persisted receipt
within the same claim transaction. The losing timer occurrence is superseded
for that wait only; never disable a reusable schedule globally. Cancellation
or approval revocation cannot be overridden by a late winning event.

Joining inputs does not union their permissions. All inputs must match the
same admitted tenant/team/work owner and compatible source grants. Private
source capabilities remain scoped; downstream output must satisfy the whole
disclosure basis. A configurable join cannot weaken approval, budgets or
provider mandatory gates.

## Migration and acceptance

1. Introduce input/join schema, target addressing, signal receipts and
   scheduler occurrence binding before exposing the UI. Existing workflows
   retain their behavior; do not reinterpret a list of triggers as `all`.
2. Convert one timer/event race (for example a conversation check-back that
   yields to a new reply) and one all-input wait (attachments plus exact human
   approval), using existing domain state/services.
3. Migrate standalone product timers by source. Keep old IDs and due dates
   mapped to their occurrence, with one dispatcher owner and rollback-safe
   fencing. Do not delete stuck reminders or replay all old due dates.
4. Verify simultaneous triggers, repeated inputs, late/early arrivals,
   signal-before-wait, restart, multiple workers, DST/missed schedules,
   cancellation, source revocation and two conversations with identical
   timings. Each logical continuation occurs once with all causal receipts.
5. Verify the same next step is editable once and reached by every configured
   trigger, with the matching/winning inputs visible in the existing run view.
   Any/all labels must explain their behavior; no model call is used to join.
