# Done one-off schedules: verification

The rule, the record field, the agent's Triggers tab and its paged done list
follow [done schedules](../standards/done-schedules.md). These are the checks
that hold them.

## Focused Turbo gate

```sh
DATABASE_URL=… pnpm exec turbo run test:index-pagination \
  --filter=@nessie/team-admin --filter=@nessie/api \
  --filter=@nessie/worker --filter=@nessie/admin --concurrency=1
```

Use a migrated database the worker may use exclusively: its case drives the
real scheduler, which claims every due trigger in the database. With
`DATABASE_URL` unset, every PostgreSQL case skips.

| Package | File | What it holds |
| --- | --- | --- |
| `@nessie/team-admin` | `test/trigger-done-db.test.ts` | One table of row shapes against the in-memory rule and both database filters; the live and done lists splitting an agent's triggers with none lost; forward and backward pages with a total; the conversation filter; the Personal Assistant's author arm; a new time making a done one-off live again from either door. |
| `@nessie/api` | `test/agent-done-trigger-routes.test.ts` | `?state=live`, `/triggers/done` with outcomes, the live-only activity read, malformed queries, and a member's refusal on every part. |
| `@nessie/worker` | `test/db/schedule-done.test.ts` | A one-off the scheduler fires reads as done to `list_scheduled_tasks` and both lists, returns when re-timed, and no longer counts towards the 25-schedule cap. |
| `@nessie/admin` | `test/trigger-done-presentation.test.ts` | Done outranking the stored status in the shared sentence, no Run now on a done one-off, the editor saving a new time, and no surface rebuilding the rule. |

The API and admin legs run the rest of the existing log-and-history pagination
gate in the same task ([log and history pagination](log-history-pagination.md)).

## Headless journey

```sh
NESSIE_AGENT_SCHEDULE_EVIDENCE_DIR=<outside the checkout> \
  pnpm --filter @nessie/admin test:e2e:agent-schedule
```

A pure fixture suite (`admin/e2e/agent-schedule/`): the real `AgentTriggerPanel`
and `AgentScheduleTab` over a stubbed client, at 1280 and 390 px. It starts its
own Vite server on this worktree's admin port and never runs in CI. Build the
admin's workspace dependencies first
(`pnpm exec turbo run build --filter='@nessie/admin^...'`).

States, each photographed:

- **Nothing set up.** The empty line, both doorways, no done list.
- **Live only.** Every live trigger in full, no deliveries block, no "Next
  run" on a trigger that has none.
- **Live with done.** Done one-offs one line each under the live schedules, not
  On, with no Run now, Pause, Resume or Edit, and no pager for four rows.
- **63 done.** Bounded pages, the live rows on every page and above the done
  list, a reload staying on the page with the chosen size, no unpaged read
  without `state=live`, no per-row delivery read, and (in `AgentScheduleTab`)
  the pager in view however far the body scrolls.
- **A member without a DM** (`member`). The agent page checks access. The
  server refuses the live, activity and done reads. Only the owner or admin
  notice appears. In a shared room (`member-room`) no trigger read is made.
- **A member with a DM** (`member-empty`, `member-dm`). An empty result
  offers to ask the agent for a schedule. A live schedule and a done one-off
  each open their own page. Neither offers management controls.
- **Their own Personal Assistant.** Read-only rows, done rows that do not open,
  **Add an “Email received” trigger**, and no link to Automations. Open the
  editor, choose the synthetic personal mailbox and close without a write.
  The editor offers neither another event nor a shared channel. The separate
  agent-triggers fixture covers saving and consent.
- **A conversation's Triggers tab.** The done read carries `threadId`, and
  only that conversation's rows show.

It then follows each doorway: a done row to the trigger's page, **Ask … for a
new schedule** to the conversation with the agent, and **Add a trigger
yourself** to the editor. No state of the tab shows a primary button.

With `&actions=retry`, the live list and the trigger page hold the first
**Run now** request open. A second press must not create another delivery.
Other rows stay usable. The first **Pause** fails on purpose. The page
must replace the earlier **Run now** confirmation with the error. Both
the row and the page show a single inline error without a duplicate toast.
The second **Pause** must clear the error and show **Turned off**.

In **Add a trigger yourself**, submitting a blank name must focus the name
field and show its inline error without saving. Name it, choose **Schedule**
and submit without a time. **Run at** must receive focus and clear its error
when filled. Switch to **Cron**, submit with no repeat choice and expect one
message linked to **Repeats** and focus on **Hourly**. Choose **Hourly**, then
**Daily 9:00**. Only the last choice is pressed. A custom time under
**Advanced** clears that selection. Clear the expression, submit and correct
the time to dismiss the message. The fixture should record no writes.

Edit **Disk space watch**
and leave **Every N minutes** with `1.9` entered. The field must show an
error without saving. Correct it to `1e2` and leave the field. The editor
must save once with an interval of 100 minutes. With `&clock=hold` the fixture
keeps that save pending while the runner edits the description. Releasing
the reply moves **First run** from 11:00 to 12:10 UTC. The description
update must omit `nextRunAt` and `interval_minutes`, preserving the exact
server time including seconds. Choosing 11:00 again by hand must send it
once. Repeat on iOS and Android with a delayed interval response. If a new
time was chosen during the wait, it must remain in the field and save next.

The two other screens that word a trigger's state are driven too, over the
same data: **Automations › Schedules and triggers** (a done one-off reads Done
with when it last ran and no next run; `?status=done` asks the server for done
one-offs only) and a done one-off's own page, for one the agent made and one
the editor made (Done, with no Run now, Pause or Resume).

`--capture-only` takes the same shots and asserts nothing. The fixture answers
the whole-list read the panel made before the split as well, so the states can
be photographed on a revision that predates the done list;
`NESSIE_AGENT_SCHEDULE_SHOT_PREFIX` names those shots.
