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

## Migration

Standing policies are ended as replaced. The former write endpoint returns 410
and the preparation tool is no longer offered. Historical policy and session
references remain readable for existing session ownership and audit. They cannot
bind a new run or enforce a work limit. New sessions store their own owner and
context references without creating a standing policy. Existing queued/waiting
records are resumed by the migration drain described in
[ticket workflows](ticket-work.md#upgrade-and-retained-records).
