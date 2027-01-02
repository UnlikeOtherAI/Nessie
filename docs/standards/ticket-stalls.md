# Stalled tickets

Nessie checks which tickets In progress are not moving. The check is
deterministic: it reads the ticket, its agent's work, runs, reminders, questions,
coding sessions and dependencies, and never what anybody wrote. It says **that** a
ticket is not moving, why, and since when. What to do about it is judged by the
agent or person who reads it.

`readStalledTickets` in `packages/team-admin/src/ticket-stalls.ts` is the only
implementation. The rules are the pure function `ticketStallOf`; the reasons and
the times are in `packages/schemas/src/ticket-stalls.ts`.

## The reasons

The first one that applies wins.

| Reason | The fact | Counted after |
| --- | --- | --- |
| `waiting_person` | A question, an approval, a form or a coding session waits for a person | at once |
| `model_unavailable` | The agent's last run was refused a model, a credential or credit, and none has started since | at once |
| `failing` | The agent's last run failed for any other reason, and none has started since | at once |
| (moving) | A run or a coding session is at work, or the agent said when it will look again | |
| `waiting_machine` | The agent's work waits for a computer | at once |
| `blocked` | Nothing runs, and a ticket it depends on is open | at once |
| `stopped` | The agent's work was parked | at once |
| `merged` | The pull request merged, and the ticket is still In progress | 1 hour |
| `idle` | The agent's work is open, and nothing runs or is planned | 1 hour |
| `stopped` | The agent's work ended, and no person has the ticket | 1 hour |
| `not_started` | It is assigned to an agent that never started | 1 hour |
| `quiet` | Nothing at all has happened on it, whatever its agent plans | 3 days |

If the ticket agent's Computer just went offline before a run started, the
worker can wait up to three minutes from the run's creation. It rechecks the
same pending job every 30 seconds. A delayed job gets only the time left.
The agent still needs an active assignment, a usable team grant and a fresh
model report before the run starts. Paused work and previous attempts are
ineligible. After the deadline the usual offline notice applies.

When a Computer reconnects before picking up an agent's local CLI request,
the first failed run can bring the automatic check forward to one minute.
This check reads the current status. It cannot replay the interrupted request,
replace an explicit reminder or bypass a hold. Consecutive failures keep the
usual hourly limit.

An agent that looks at its own ticket is not movement. The automatic hourly check
([reminders](ticket-work-reminders.md)) is not a plan, and a wake by a reminder and
the run it starts are not activity: only what the agent then does is, such as a
comment, a move or a coding session. Without this rule every ticket of a live agent
would look busy for ever, because it is woken every hour.

An agent that cannot run is said at once, even while its coding session works or a
check is planned: nobody reads what the session reports, and the check may fail the
same way. On 26 December 2026 the installation's OpenAI account ran out of credit,
every ticket run failed, and nothing said so. The time shown is the first failure
since a run last ended well. The class of a failure is on the run's `run.failed`
event (`payload.reason`); `RUN_FAILURES_WITHOUT_A_MODEL` lists the ones a person has
to repair, including non-retryable local/CLI model faults (`local_cli_signed_out`,
`local_cli_not_installed`, `local_cli_unsupported`, `local_cli_incomplete`,
`local_configuration`, `local_endpoint_protocol`). A run that is
on its way is the retry, so it clears the row until it ends.

A ticket a person took over only counts after three days, because people work
without leaving a trace. An epic moves when its tickets move. A coding session
counts as working only while its computer reports; an offline computer says
nothing. One read looks at the 200 tickets that changed longest ago.

## Who reads it

- **People:** the project's Overview, under **Needs your action**, on web, iOS and
  Android. Each row opens the ticket. A ticket already listed for another reason,
  such as an offline computer, is not listed twice.
- **Agents:** `ticket_list` with `needsAttention: true` returns the stalled tickets
  with a sentence for each. An agent that leads projects is also told how many
  there are on a person's own turn in the project's rooms
  ([project kickoff](project-kickoff.md) shares that note).
- **The ticket's own agent:** the hourly check below.

A ticket opened by an agent's run follows that run's read rule. Overview and
`ticket_list` leave it out for a reader who may not read the run, and the note to
the lead agent never counts it.

## What the ticket's agent is told

Active assignments get an hourly check (`ensureTicketWorkCheckBack`). Two idle-waiting
states back off automatic fallback checks to 12 hours
(`TICKET_WORK_IDLE_REVIEW_CHECK_BACK_MINUTES`) and honour explicit `check_back_in`
intervals up to 24 hours while event wakes (`dependency_unblocked`, human replies,
session activity) still fire immediately:
- a `Review` ticket with no unreleased writers, no active native or pending T3 reviewers,
  no open-PR failing/pending CI, and all coding-session settlements confirmed (including
  after a settled merge while waiting on UAT) or awaiting a human answer.
  A disputed retirement awaiting owner confirmation also permits this interval.
  A longer interval does not confirm settlement. The private wake identifies the outstanding check
  under the session's current access rules. It does not ask for another retirement
  attempt or a duplicate request. The shared row carries only the reminder note.
  Ticket views, kickoffs and fired reminders also correct previously queued automatic Review notes.
  Only after the owner confirms the earlier session is settled and archived in T3 Code,
  use `dev_thread_organize` with `action:settle` and `retire:true` for that session to record
  the receipt. Verify it before Done. Kickoffs and wakes identify automatic checks separately from explicit notes.
  Explicit notes retain their original text.
- an `In progress` or `Review` ticket blocked on open formal prerequisites or awaiting a
  human answer whose unreleased coding sessions are recently observed cleanly idle with
  confirmed CI (already-notified failed checks on the current PR head with no pending
  outbox also allow backoff on an idle unreleased writer or the newest cleanly archived
  released writer matching an open PR while retired feedback stays current), no merged PR
  awaiting closure, no active reviewers, and no pending settlements.
The minute sweep tightens reminders back inside 60 minutes as soon as a ticket leaves
either state. Parked work waits for a person and cancels its reminders. When
that check, or one the agent set itself, wakes the agent on a ticket that is not
moving, the kickoff says so with the reason and since when, and asks it to
continue, ask the person who can unblock it, or move the ticket
(`describeReminder` in `worker/src/control/ticket-work-events.ts`).

The check used to be lost when a run failed before its first model call, and
nothing noticed that it was missing: the ticket stood In progress and nobody looked.
Every failed run now sets the next check (`armTicketWorkCheckBack`), and
`ticket-work.sweep` restores one that is missing for any other reason once a minute
(`restoreTicketWorkChecks`):

- only for active work with nothing running and no check pending;
- never after a person cancelled the check or the run;
- never for work last woken over 24 hours ago. That work is listed for people, and
  a release does not wake every old record at once.

There is no separate quiet wake. The one removed on 2 October 2026 stays removed.

## Verification

- `packages/team-admin/test/ticket-stalls.test.ts`: every rule, without a database.
- `worker/test/db/ticket-stalls.test.ts`: the read against real records, what the
  hourly check tells the agent, and the checks that are and are not restored.
- `admin/e2e/projects-docs`: the rows on Overview (`?quality=active`).

## Ticket and T3 reconciliation

On an existing ticket reminder, including the hourly check, check every T3 writer
of the current assignment against its own merge and settlement receipts. Flag
unconfirmed sends, unresolved moves, protected requests, stopped reservations,
and an hour without status or progress. Check explicit shared references for
blockers and leave decisions to the owning ticket. This also
covers active work in Review. Parked assignments receive no reminder. A waiting session, active work in Review, or a missing settlement
receipt is a prompt to verify, never permission to move or settle. The import
sweep records only an observation time for an unsettled verified copy that it
cannot close. That hint expires after an hour. A branch match alone is silent.

This check runs inside the worker and adds no timer or model call. The CTO
follows the [hourly procedure](../platform-skills/t3-mcp/SKILL.md#hourly-ticket-and-t3-check-for-the-cto)
for judgment and follow-up. The reminder carries a fixed status hint. A signed Computer signal can also
advance a request check independently of the hourly reminder.

For a platform-created hourly check, the worker can record the check and schedule
the next one without inference. This requires a single writer with a fresh status,
a recent completed action or response on the current visible turn and no PR,
unresolved request, thread wait, move, send or shared blocker. A timestamp change
alone cannot defer the agent. A queued turn or an unlinked PR observed in T3
invalidates the previous activity evidence. A released writer remains readable under the
current ticket grant for checking missing settlement receipts.
A reminder explicitly requested by the agent always fires, even with identical text.

When T3 Code leaves an answered or superseded async question from an earlier turn
counted in `pendingRequestCount` after subsequent turns start and complete, the worker
clears the busy fence for write, publish, review, configure, organize, merge-reconciliation,
and coordination-delivery gates only when the thread is terminal with `activeRunId = null`,
`pendingQuestionRequestIds` (when reported by newer T3) is empty, `t3_pending_request(list)`
accounts for every counted pending request (ruling out approvals and secrets), an
unchanged terminal header re-read brackets the list call, and every listed request ID is
already `closed` (superseded by a later turn — even if the earlier question was never
answered) or `delivered` (answered) on an earlier `runId` in `dev_ticket_coordination`
with no open current-turn protected request.

For read and observation paths only (`dev-thread-requests` polling, `workflow-progress`
inactivity checks, and `dev_thread_read`), the same exact-count, post-list header re-read,
and prior-run `closed`/`delivered` proof also applies while the current turn is actively
running (`status = 'running'`, `activeRunId = latestRunId = lastRunId`, not archived,
settled, or blocked on a thread wait, and with no current-run pending request item), so
active sessions remain in `working` state instead of false `waiting / pending`. Inside
the fenced `dev-thread-requests` transaction, proving that every counted pending request
is a stale prior-run question also closes resolved current-run `protected:` rows so a
mid-run approval or secret resolved in T3 does not wedge the session or block its
completion wake. All write/publish/settlement gates (`dev_thread_publish`,
`dev_thread_review`, `dev_thread_send`, `dev_thread_configure`, `dev_thread_organize`,
merge reconciliation, coordination delivery) remain strictly terminal-only, and any
unverified question, non-question approval/secret request, or `dev_thread_move` on a
thread with `pendingRequestCount > 0` stays fail-closed.

When a T3 thread is terminal and idle (`activeRunId = null`, not `waiting` or running),
a non-awaited `kind: 'command'` entry in `pendingBackgroundTasks` whose `runId` appears
strictly after the latest started run in validated `recentRuns` with a terminal status
(such as a dev server left behind by an earlier turn) does not keep `t3WorkInFlight` or
`t3TurnBusy` true. Awaited commands (`awaited: true`), commands without a `runId`,
current-turn commands, `subagent` tasks, `monitor` tasks, `background_task` entries,
unknown task shapes, unknown or still-active prior runs, omitted or ambiguous `recentRuns`,
unstarted failed heads, and non-terminal statuses all stay fail-closed.

Every pending T3 question, approval, secret, child subagent request (`approval_request`,
`user_input_request`, `secret_request`), live withheld-turn request, failed question
classification, and terminal or lost session stop (`completed`, `failed`, `cancelled`,
`interrupted`, `rolled_back`, `closed`, `read_only`, `idle`, terminal stop with pending
requests, `thread_not_found`, `signed_out`, `credential_changed`, `moved_unresolved`,
persistent transport or `pendingQuestions` failure after 3 consecutive multi-replica
errors, or an outside hard stop/closure/pending request) triggers the assigned ticket
agent via a deduplicated `t3_request` trigger delivery (`dev-thread-requests.ts`,
`dev-thread-check.ts`, `dev-thread-stop.ts`, 10s fallback sweep with bounded multi-page
draining and Postgres-backed `dev_thread_loss_state` episode tracking cleared only by a
successful worker check). Private human decision notices keep their exact disclosure and
approval fences: human routing commits before the agent wake transaction so a paused Goal
or mixed-batch wake refusal never rolls back private cards, and content-free wakes never
quote hidden question text, secrets, request IDs, or approval IDs. Clean completion of an
unadopted outside turn and completed results on turns with withheld audience stay
intentionally silent.
