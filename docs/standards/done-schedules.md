# Done one-off schedules

A one-off schedule runs once. After that it is **done**: nothing will run it
again until somebody gives it a new time. This file says how the product knows,
and what each surface does with the answer.

## The failure this was written after

A one-off kept reading as **Active** after it had run, with a next run of "—"
and Run now, Pause and Edit beside it. The scheduler had done the right thing:
it cleared `next_run_at`, and its claim query only takes rows with one, so the
row could never fire again. Nothing recorded that it had finished.

Two doors write a one-off, and each left a different row behind:

| Door | Stored config | After it runs |
| --- | --- | --- |
| The agent's own `schedule_task` (`kind: "once"`) | `{ mode: 'once', at }` | `status: active`, `next_run_at: null` |
| The trigger editor's **One-off** | no `cron` at all | `status: paused`, `next_run_at: null` |

The first read as Active. The second read as Paused with a Resume that changed
nothing, because a one-off has no cadence to re-arm. Finished one-offs also
counted towards the 25 active schedules a person could then hold per agent, so
the 25th reminder locked them out of scheduling. That cap is gone now: no count
of schedules refuses another. Past a person's 25th active schedule with an
agent, another waits for their Approve on a card in the conversation it came
from ([personal-assistant tools](personal-assistant-tools.md)); a done one-off
is not counted.

## The rule, in one place

`packages/team-admin/src/trigger-done.ts` decides it:

> A `scheduled` trigger that is a one-off (`config.mode === 'once'`, or no
> `cron`) with no `next_run_at`, whose status is `active` or `paused`.

It is **derived, not stored**. There is no migration and no backfill, rows that
finished before the rule existed read correctly at once, and giving a done
one-off a new time makes it live again without a second write to keep in step.

Not done, deliberately:

- `error` and `needs_reauthorization`. A schedule stopped by a failure keeps
  its own word and its remedy.
- A repeating schedule past its **Stop after** time. It stays Turned off; see
  [open question](#open-question).
- Every type that is not `scheduled`. An interval, a webhook or an event has no
  single occurrence to spend.

The rule is written twice in that file, side by side: `isDoneOneOffSchedule`
for a row in hand, and `doneOneOffScheduleWhere` / `liveTriggerWhere` for the
database, because a list pages done rows on the server. `liveTriggerWhere`
names the cases that keep a trigger live instead of negating the done rule. A
JSON path comparison answers NULL for a missing key, `NOT NULL` is still NULL,
and a row the database could not decide would drop out of both lists.
`packages/team-admin/test/trigger-done-db.test.ts` holds the three to one table
of row shapes and proves the two lists split an agent's triggers with none lost.

## Who reads the answer

No surface works it out from a status and a missing next run.

- **The record.** `mapTriggerRecord` sets `AgentTriggerRecord.done` (present
  only when true). Every route, MCP tool and agent tool that returns a trigger
  record carries it.
- **The admin.** `triggerStateSentence` (`admin/src/lib/status-sentences.ts`)
  words a trigger's state and puts Done above the stored status. The agent
  panel, the Automations list, the trigger page, a workflow's trigger dots and a
  to-do template's schedule link all call it. `canRunTriggerNow` refuses a done
  one-off: the fire route takes only an enabled, active trigger, so the button
  would work for an agent-made one-off and be refused for an editor-made one.
- **Automations.** `GET /api/v1/workflows/triggers?index=1&status=done` lists them; `active`
  and `paused` leave them out.
- **The agent.** `list_scheduled_tasks` reports `done`, `agent_trigger_list`
  reports `status=done`.

## The agent's Triggers tab

`AgentTriggerPanel` is the agent page's Triggers tab (`?tab=schedule`), a
conversation's Triggers tab and the dashboard designer's schedule list.

- **Live triggers the reader can see are shown on top.** `GET
  /api/v1/workflows/agents/:agentId/triggers?state=live`, with its activity read
  (`…/triggers/activity?state=live`) covering the same rows.
- **Done one-offs sit under the live schedules, one line each**: name, when it
  ran, how the run ended. A row opens the trigger's own page, which holds what
  it was told to do and its deliveries; **Edit** there gives it a new time.
- **Done rows are paged on the server.** `GET /api/v1/workflows/agents/:agentId/triggers/done`
  takes the shared pagination query (`limit`, `cursor`, `direction`) plus
  `threadId`, which a conversation's Triggers tab sends, and answers
  `{ trigger, lastOutcome }` rows newest first with a total. The outcome rides
  with the row so the activity read never has to walk every schedule an agent
  finished. In the Android conversation tab, use the nested `trigger.id` for
  both page deduplication and rendering. The wrapper has no ID of its own.
- **The reads keep the list's gate.** All three use `holderForRead`. An owner
  or admin manages a shared agent's triggers. In their own session, a member
  can also read triggers they set up for their own DM with that agent in the
  selected team. On the Personal Assistant, each person sees only their own
  triggers. Live and done rows share the same visibility filter.
  Done rows on a shared agent show the Private
  marker next to the reader's private schedules. See [trigger visibility](trigger-visibility.md).
- **The pager goes where the page's footer is.** `AgentScheduleTab` renders the
  panel in `PageBody` and `DoneSchedulesPager` in `PageFooter`. A panel inside a
  conversation has no page footer and closes its own list with the pager.
- **The tab is named Triggers on both surfaces.** A schedule is one kind of
  trigger beside events, webhooks and manual starts, so the tab that lists
  them all carries the general word, and its first line names the kinds. The
  agent page's tab keeps the id `schedule`, so `?tab=schedule` still opens it.
  "Done" stays a schedule's word: it is the state of a one-off that has run.
- **Nothing is a primary button.** A new schedule is asked for: every agent
  holds `schedule_task` (once, repeating or at an interval), so the panel
  leads with a link into a conversation with the agent. The doorway promises
  a schedule and no other kind, because that is what an agent sets up for
  itself when asked. The Personal Assistant also sets up Email received
  (`email_trigger_setup`), and its sentence names both. **Add a trigger
  yourself** opens the editor for what asking cannot do (a webhook, an event,
  a board column), and for the one case the editor alone targets: this
  conversation. A built-in agent holds no trigger, so it is offered neither.
- **An empty list says where it is empty.** The agent's page says the agent
  has no triggers; a conversation, which lists only the triggers that answer
  in it, says it has none in this conversation.

A row no longer lists its recent deliveries. They are on the trigger's page,
paged ([log and history pagination](../testing/log-history-pagination.md)),
and one "Last ran" line answers what the row is asked.

## Open question

A repeating schedule past its **Stop after** time is stored `paused` with no
next run, on purpose: extending the end date and resuming brings it back. Its
Resume changes nothing until the end date moves. Whether it should read as
Done as well is Ondrej's call; the rule above would take one more arm.

## Verification

The focused Turbo gate and the headless journey are in
[done schedules verification](../testing/done-schedules.md).
