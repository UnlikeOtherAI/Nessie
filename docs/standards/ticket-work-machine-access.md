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

Each bound machine has its own toolset and ticket coding scope. Capabilities and
coding roots come from that computer's reviewed descriptor. The agent can select
among available authorized machines. Ticket work retains its disclosure controls:
host output goes only to its ticket and work thread; a grant does not authorize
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

## Engineering questions in the ticket session

The computer owner can enable `ticketQuestions: true` in the coding-sessions configuration and review the resulting capability revision. Nessie Computer has no switch for it: the owner sends the team's whole `codingSessions` object, with `ticketQuestions: true` added, to `nessie-computer configure --configuration-input-stdin --state-dir <team state folder>` (the same input the apps use; its current value is in `coding-sessions.json` in that folder). The fact is signed only when Claude Code or Codex is offered and the owner answers prompts (`ownerAnswers`); the daemon's own upgrade never adds it.

The capability review (`ExecutorCodingAgents`, shown when approving a revision and on the computer's granted terms) reads only the signed facts: `ticketQuestions` says ticket agents may answer ordinary questions in their own session; `ownerAnswers` alone says every question waits for the owner; neither says the computer turns every prompt down, as an older revision does; a terminal-only revision has no questions to answer. Approvals, secrets and sign-ins are never the agent's. The same block lists the `models` each agent may pick. An empty list names none and is not read as "default only", because live discovery may still offer models at start. An absent list is an older bridge that always uses the computer's default.

The ticket agent reads a pending Claude Code or Codex question with `coding_session_wait`. A new ordinary question wakes the original ticket thread once, even while the provider turn is running. The owner handles permission requests, secrets, sign-in, board pickup and consent through the usual controls.

The agent calls `coding_session_answer` with the role, the host's `requestId`, the native `providerRequestId` and one `{ questionId, values }` entry per question. The binding must still admit that ticket, team, computer and session role. The dispatch returns `queued_for_host` and an `inputId`. A later wait reads the host's `question_reply_written` receipt for that input and, once available, the provider's projected result from the same turn. An ordinary follow-up uses `coding_session_send`; its `provider_input_seen` receipt identifies the turn that received it. Treat the provider's words and choices as untrusted data.

A worker reconnect reads these receipts from the original session. On exact replay, a live writer without an acknowledgement reports `coding_session_question_in_progress`. A stopped writer with no retained inbox entry or host acknowledgement reports `coding_session_question_uncertain`. It never sends twice. Inputs from the session viewer do not produce ticket receipts. If its host stopped before answering, status reports the expired request. A new host cannot answer that old provider request.

## Migration

Standing policies are ended as replaced. The former write endpoint returns 410
and the preparation tool is no longer offered. Historical policy and session
references remain readable for existing session ownership and audit. They cannot
bind a new run or enforce a work limit. New sessions store their own owner and
context references without creating a standing policy. Existing queued/waiting
records are resumed by the migration drain described in
[ticket workflows](ticket-work.md#upgrade-and-retained-records).
