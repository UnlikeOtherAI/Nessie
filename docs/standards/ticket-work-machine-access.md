# Computers for ticket work

Ticket workflows use the existing agent assignments in Computers. There is no
per-trigger machine pool, second permission card, offline wait duration or
per-ticket machine budget. Configure the workflow through Project Manager in
Configure Board Settings; grant or revoke machine access in Computers.

## Historical policy attribution

Retained standing-policy and ticket-session reads use the record's original
organization and the current viewer's original UOA subject/org/team/epoch proof
to resolve human labels. Names are nullable, including trigger author, policy
author and ending person; a missing target retains its stable product reference.
Canonical display does not change policy eligibility, owner keys, ticket access
or history. Viewer refusal is 403 and dependency outage is retryable 503. Local
no-IdP presentation keeps locally owned names. No external profile read belongs
inside a policy mutation or a committed outcome.

The standing-access panel and ticket coding-session rows use the existing
Computers surfaces. The retained trigger machine-access REST view is historical;
its old presentation helper has no confirmed production renderer. Do not count
helper tests as a reachable UI or recreate the retired per-trigger setup. That
reachability status remains explicit alongside rendered verification of the
existing Computers consumers.

`test:machine-access-people` runs through Turbo with an exclusive migrated
`DATABASE_URL`, `TZ=UTC` and the hosted test encryption ring. It combines the
machine-attribution fixtures, existing historical policy/session routes and the
message/card authority fixtures affected by extracting their shared historical
person resolver to `@nessie/team-admin`. The focused gate passed 22/22 cases
with zero skips on 6c4660553; API typecheck passed 36/36 tasks. The separate
[Admin ledger](../testing/admin-audit-remediation.md) records controlled
HTTP/headless proof on the existing Computers consumers.

The machine-attribution PostgreSQL fixture cleans up only after all assertions
pass. Failure retains its records and reports stable fixture/organization/policy/
principal/executor IDs; even seed failure disconnects the database client. No
credential or upstream profile content belongs in that diagnostic output.

Background trigger/edit
notices still read legacy labels and require their separate accepted authority
and writer-retirement work; this interactive cutover does not accept them.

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
