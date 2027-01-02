# Ticket work — reminders and delivery recovery

This chapter of [ticket workflows](ticket-work.md) describes agent-chosen
progress checks. The written workflow decides when to check again; there is no
ticket-wide quiet timer, per-ticket wake ceiling or offline-hours gate. Active work
is checked at least hourly: a longer `check_back_in` is shortened to 60 minutes, and
a run that ends without one gets one. Two idle-waiting states back off automatically to
12 hours (`720` minutes) and honour explicit `check_back_in` delays up to 24 hours
(`1440` minutes): (1) a `Review` ticket with zero unreleased writers, no active native
or pending T3 reviewers, no open-PR failing/pending checks, and all settlement receipts
confirmed (including after a confirmed settled merge while waiting on human UAT/closure,
or when a superseded archive-retirement reversal has already been escalated to the owner
via `ownerCheckAt`), or awaiting a human answer; and (2) an `In progress` or `Review`
ticket blocked on open formal prerequisites or awaiting a human answer whose unreleased
coding sessions are recently observed cleanly idle with confirmed CI (on the ticket and
any work units — already-notified failed checks on the current PR head with no pending
outbox allow backoff on either an idle unreleased writer or, when no unreleased writer
matches the open PR, the newest cleanly archived released writer whose confirmed snapshot
matches its `pr_head`, while `reconcileRetiredFeedback` keeps open-PR `snapshot`, `status`
and `lastChecks` fresh without touching `notified` or queuing turns so any new head,
pending/unknown/incomplete/newly failed check, or failed read tightens the reminder back
inside 60 minutes on the next sweep), no merged PR awaiting closure, no active native or
pending T3 reviewers, and
no pending settlements. Leaving either state (unblocking, an answer, newly failing or
pending checks, active sessions, a merge, or recovery of a peer Computer that previously
blocked a released import scan) pulls any reminder beyond 60 minutes back inside the
hourly window.
After a single failed wake (for example a brief local-host offline blip), both idle states
retry hourly instead of backing off 12 hours; two consecutive failures restore 12-hour backoff
so persistent outages do not spam hourly notices.
When the ticket is not moving, the check says
so ([stalled tickets](ticket-stalls.md#what-the-tickets-agent-is-told)).
[Active T3 writer supervision](workflow-designer.md#active-session-supervision)
tracks a particular running turn separately. It never schedules a reminder.

## Agent reminders

`check_back_in { minutes, note }` is available to ticket workers. `minutes` must
be a whole number from 5 to 1440. The note records what the agent is waiting for.
A reminder is an `agent_reminders` row, not a scheduled trigger: it continues the
same work as the agent, without borrowing a person's identity.

A ticket holds one pending reminder. Setting another replaces it under the
work-record lock. The scheduler claims a due reminder within its delivery
transaction and creates one deduplicated `reminder:<id>` delivery. The work seam
continues the existing thread and includes the note. Historical wake counts are
observations only; they do not stop this continuation. A delivery that throws is
retryable through the existing delivery retry path.

When a ticket run is busy, a reminder or session update can wait in its thread.
Delivery records the arrival. Check for a subsequent run before counting pickup.
The worker checks the queued message's own parent and current permissions when
the slot opens. Each thread drains in a separate transaction. A failed attempt
leaves its work queued for the next sweep while other threads continue. Do not
replay the notification or clear the queue to recover it.

Ending work cancels its reminder. Historical parked records reject reminders
until resumed; entering Review no longer parks new work. A board editor can
cancel a pending reminder from the ticket through
`DELETE /api/v1/tasks/:taskId/work/reminders/:reminderId`. Cancellation records its
author in the work thread and audit log. Ticket readers cannot cancel it.

Outside ticket work, at most three of an agent's reminders wait at once in one
conversation (`AGENT_REMINDER_PENDING_PER_THREAD`), so a self-wake cannot
multiply. No count per day refuses a check-back: an agent waiting on CI or a
person checks back as often as it judges right, at most every five minutes, and
the people in the conversation see and can cancel its pending reminders.
These runs use purpose `agent.reminder` without an effective user, and drain
alone. System-agent DMs and runs speaking for a person in a shared room refuse
such reminders. Losing channel access cancels a due reminder as undeliverable.
People can see and cancel pending conversation reminders in that conversation's
Details. A thread’s Details uses `/channels/:channelId/threads/:threadId/info`
and keeps that thread through section changes, reload and Back; the channel’s
General Details retains `/channels/:channelId/info`. A Reminders header action appears while one is pending. The list
includes only reminders in the selected team and current conversation that the
reader can currently open, whose creating run they can currently read; a
private conversation keeps control with its original author. An unknown
creating run does not supply an inferred author and is withheld. Cancellation
conditionally changes a still-pending reminder to `cancelled`, reason
`person`, racing the scheduler's pending-row claim. Ordinary agents can list
and cancel their own current-conversation reminders when acting for a current
person. These are `AgentReminder` operations, not `AgentTrigger` schedules;
ticket-work reminders remain on the ticket and board-editor controls.
The current-conversation list reads at most 50 pending rows per page and returns
`nextCursor` when another page remains; Details offers Show more, and the agent
list accepts that cursor. A header action signals presence without claiming a
total count before later pages have been checked.

The focused real-stack doorway proof is the admin’s
`test:e2e:reminder-details-real` on its own migrated database and worktree
ports. It opens a non-General conversation’s actual header Details, switches
sections, reloads, returns through Back and cancels the persisted reminder at
1280 and 390 px; it also preserves the channel General doorway. The shared
Details doorway grid uses one bounded column so its truncated descriptions
cannot widen the pane and push reminder cancellation out of view. The browser
checks that Cancel is inside the viewport before scrolling and that the Details
body has no horizontal overflow. No model
execution or remote provider is needed.

## Questions and serialization

An agent's `ticket_comment_add` with `awaitsAnswer` records an open question.
A direct comment from a signed-in person (`session`) or an imported board reply
closes it without interpreting the text. Direct API credential (`token`) and
system comments remain visible but leave the question, its card and the paused
work clock intact. The server derives the origin from the credential.
On a writable mirror, a provider webhook or sync can import a posted comment
before Nessie saves the local copy. That first import counts as a board reply.
A later local write preserves the imported event. A sync of an already saved
copy does not answer the question again.
Only an event admitted by the current origin and board-access rules wakes the
work; an answer does not grant access. A human message or move that wakes the
work also clears its open question. A reminder does not count as an answer.
Formal prerequisites (`dependency_unblocked`) and board-editor replies
(`awaitsAnswer`) wake the work immediately, so agents should not set short
`check_back_in` reminders just to poll for them; exit silently and let Nessie
schedule the next check (up to 12 hours when idle).

Preserve lock ordering: ticket, thread run slot, work record, reminder. A
reminder claim takes the slot before the record and reminder; teardown holds
the ticket before ending work and cancelling reminders. Pending events coalesce
behind an active run. The elapsed active-work clock remains historical activity
data and enforces no ticket-hours allowance.

## Periodic sweep

`ticket-work.sweep` is enqueued once per minute by its time-bucket idempotency
key. It drains legacy queued/waiting records in pages through
`resumeLegacyTicketQueue`, rechecking their current trigger and ticket flow.
This is upgrade recovery, not a machine scheduler.

It also recovers ticket dispatch, thread-message and session jobs dead-lettered
within the last day. A conditional update marks each job before dispatch, so
only one sweep recovers it. Existing delivery deduplication prevents a second
start. Last, it restores the hourly check of live work that lost it
([stalled tickets](ticket-stalls.md#what-the-tickets-agent-is-told)).
Retries of historical quiet deliveries settle as `no_longer_applies`.
There are no new ticket-wide quiet wakes or automatic wake-count stops.

## Verification

The worker database suites cover reminder replacement, cancellation and identity,
open questions, lock ordering, idle work exceeding historical wake counts,
quiet-delivery retirement, lost-job recovery and paginated legacy queue drain.
API route tests cover reminder cancellation rights and its audit/thread rows.
Conversation reminder tests cover team, participant, private-author and run
disclosure fences, the pending-only transition and exact thread scoping.
The workflow editor browser evaluation asserts that retired timing and limit
controls are absent.
