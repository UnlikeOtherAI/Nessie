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
| (moving) | A run or a coding session is at work, or a check-back is set | |
| `waiting_machine` | The agent's work waits for a computer | at once |
| `blocked` | Nothing runs, and a ticket it depends on is open | at once |
| `stopped` | The agent's work was parked | at once |
| `merged` | The pull request merged, and the ticket is still In progress | 1 hour |
| `idle` | The agent's work is open, and nothing runs or is scheduled | 1 hour |
| `stopped` | The agent's work ended, and no person has the ticket | 1 hour |
| `not_started` | It is assigned to an agent that never started | 1 hour |
| `quiet` | Nothing at all has happened on it | 3 days |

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
- **The ticket's own agent:** the wake below.

A ticket opened by an agent's run follows that run's read rule. Overview and
`ticket_list` leave it out for a reader who may not read the run, and the note to
the lead agent never counts it.

## The wake

`ticket-work.sweep` runs once a minute and wakes the agent of a ticket that is
`idle` or `merged` (`worker/src/control/ticket-work-stall-wake.ts`). The other
reasons wait for a person, a computer or another ticket, so waking the agent would
change nothing.

- **Once per stretch.** A record whose last wake was this one is not woken again
  until something else wakes it: a comment, a move, a check-back. An agent with
  nothing to add is not asked twice, and the ticket stays on the list.
- **From 1 to 24 hours.** Older work is listed and never woken. This also stops a
  release from waking every old record at once.
- **At most ten per sweep**, newest first.
- The stall is read again under the record's wake lock. If anything moved
  meanwhile, there is no wake.

The agent is told what the check found and that it comes once. It decides whether
to continue, ask somebody, set `check_back_in` or move the ticket.

The delivery uses the event `quiet` and the dedupe key
`quiet:<work>:<last wake>`. The earlier quiet wake, removed on 2 October 2026, was
a per-trigger timer that repeated and counted against a limit. This one has no
setting, no count and no limit, and it never ends or parks work.

## Verification

- `packages/team-admin/test/ticket-stalls.test.ts`: every rule, without a database.
- `worker/test/db/ticket-stalls.test.ts`: the read against real records, one wake
  per stretch, and the wakes that must not happen.
- `worker/test/db/ticket-work-sweep.test.ts`: the sweep and delivery retries.
- `admin/e2e/projects-docs`: the rows on Overview (`?quality=active`).
