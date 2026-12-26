# Computers for ticket work

Ticket workflows use the existing agent assignments in Computers. There is no
per-trigger machine pool, second permission card, offline wait duration or
per-ticket machine budget. Configure the workflow through Project Manager in
Configure Board Settings; grant or revoke machine access in Computers.

## Binding and command delivery

`bindTicketExecutors` validates the stored work record against the run's exact
system kickoff, agent and thread. It discovers each private computer explicitly
assigned to that agent in the organization. For each it resolves fresh availability
and uses the common candidate bundle binder with the computer's pairing owner.
That owner identity authorizes only machine operations; the ticket run continues
to act as the agent and gains no human tools, mailbox or profile authority.

The common binder and dispatch fence check current assignment, operation grants,
reviewed capability revision, machine state, owner membership and agent tool
policy. `assertTicketMachineBindingCurrent` additionally requires the exact work,
agent, active trigger and kickoff to remain live. Removing the Computers grant
fences subsequent commands. A candidate for another run, work record or human
cannot be substituted. A failed machine does not prevent another from binding.

On a local installation, the worker and daemon check the ticket agent against
the run's original authorization and the pairing owner captured on its
`mcp.call` binding. The command retains the ticket agent as its actor. Session
lists stay within the ticket namespace, and commands targeting an existing
session require its recorded computer, owner and ticket context.
For a retained local session missing its original owner stamp, the computer's
managed session report must confirm the session ID under that ticket's owner
key before the worker records its owner and context. If the original role is
missing, the worker reads the start audit for that session, ticket, agent and
computer. Until it knows which role the session holds, it defers starts for both
roles. Question reads and answers also check the recorded role at dispatch.
A session the ticket released stays out of its working set.

Removing the agent from a local computer also queues closure of its ticket
sessions there. An unreported session is covered by its original binding.
Before sending a local start, the ticket worker saves its selected role on the
command. If the worker stops, the computer’s successful receipt can restore
the session as implementer or reviewer while the ticket is active and the
original binding still grants access. Older commands without a saved role
retain the session ID and owner for cleanup until the original worker confirms
the role. Removing access also closes an acknowledged session after its run
and binding have expired.
Restoring access leaves the close pending until the computer confirms it.

Each bound machine has its own toolset and ticket coding scope. Capabilities and
coding roots come from that computer's reviewed descriptor. The agent can select
among available authorized machines. Ticket work retains its disclosure controls:
host output goes only to its own ticket (comments, checklists, Evals; not its
description) and its work thread; a grant does not authorize
sending it to another audience.

## Sessions that outlive a turn

The bridge's owner key scopes a session to machine, owner, agent and ticket work.
Per-session origins record the machine and owner context that actually started
it, not a copy of permissions. Those references are used for accounting and
teardown, never as an access grant. Different tickets cannot take each other's
sessions. A session missing from an old or incomplete heartbeat is not closed.

A turn result wakes the ticket once. Pending wakes coalesce and the agent's own
observation withdraws redundant wakes. Ending or reassigning the ticket closes
only its sessions, on the machine each actually started on. An offline machine
receives its pending close when it reconnects. The agent must resolve an uncertain
outcome before repeating the same side effect on a different computer.

## Spend and turn length

Nothing stops, queues or refuses ticket work over hours, spend or wakes. No
computer needs a per-turn spending cap to take the work. Each ticket's coding
cost is metered on its record (`costUsd`): the machine reports each session's
running total on its heartbeat and in every coding answer that carries one,
and each dollar is counted once (`ticket-work-heartbeat-costs.ts`,
`ticket-work-cost.ts`).

Nessie Computer never caps what a coding turn spends (`--max-budget-usd`) and
never interrupts a turn for its length; the retired `maxBudgetUsd` and
`maxTurnMinutes` settings are read only to keep a reviewed file's digest. Its
guards remain: an idle provider ends after `idleMinutes`, a provider that
ignores a person's interrupt ends 30 seconds later, and
`maxLiveSessionsPerOwner` bounds concurrent sessions for one owner
([host coding sessions](../executor-protocol/host-coding-sessions.md)).

## Engineering questions in the ticket session

The computer owner can enable `ticketQuestions: true` in the coding-sessions configuration and review the resulting capability revision. The ticket agent reads a pending Claude Code or Codex question with `coding_session_wait`. A new ordinary question wakes the original ticket thread once, even while the provider turn is running. The owner handles permission requests, secrets, sign-in, board pickup and consent through the usual controls.

The agent calls `coding_session_answer` with the role, the host's `requestId`, the native `providerRequestId` and one `{ questionId, values }` entry per question. The binding must still admit that ticket, team, computer and session role. The dispatch returns `queued_for_host` and an `inputId`. A later wait reads the host's `question_reply_written` receipt for that input and, once available, the provider's projected result from the same turn. An ordinary follow-up uses `coding_session_send`; its `provider_input_seen` receipt identifies the turn that received it. Treat the provider's words and choices as untrusted data.

A worker reconnect reads these receipts from the original session. On exact replay, a live writer without an acknowledgement reports `coding_session_question_in_progress`. A stopped writer with no retained inbox entry or host acknowledgement reports `coding_session_question_uncertain`. It never sends twice. Inputs from the session viewer do not produce ticket receipts. If its host stopped before answering, status reports the expired request. A new host cannot answer that old provider request.

## Migration

Standing policies are ended as replaced. The former write endpoint returns 410
and the preparation tool is no longer offered. Historical policy and session
references remain readable for existing session ownership and audit. They cannot
bind a new run, and their limits stop, queue or refuse nothing: older records
that a limit ended keep their reason (`limit_hours`, `limit_cost`,
`limit_wakes`) as history. New sessions store their own owner and
context references without creating a standing policy. Existing queued/waiting
records are resumed by the migration drain described in
[ticket workflows](ticket-work.md#upgrade-and-retained-records).
