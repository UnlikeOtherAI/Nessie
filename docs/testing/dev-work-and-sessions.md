# Dev Work and session verification

## Not in this change

Automatic pickup of the next ticket when a machine frees a slot (Builderella);
a pause item in the Nessie Computer app's menu; usage and cost history from T3
Code (`dev_machines` reports the allowance Nessie Computer already reads); a
Nessie-hosted T3 for corporate single sign-on; paired-agent (external MCP)
mirrors of the Dev operations.

The proof against a real T3 Code environment (connect, grant, start a thread
for a ticket, read its log, interrupt it, see it in T3 Code) has not been run;
the T3 transport is simulated in the database tests.

## Verification

- `pnpm --filter @nessie/admin test:e2e:dev-work` draws Work, Done, the
  first-time doorway, the phone menu, a ticket working and needing you, a T3
  log, Machines with and without T3 Code, Availability and a paused machine at
  1280 and 390 px into `~/.nessie/testing/dev-work`, over mock data, and presses
  a machine's switch, Pause all work, Resume and a ticket's machine.
  In the London clock-change case, choose each duration on the mock machine
  at 01:30 BST on 25 October 2026. An hour ends at 01:30 GMT, tomorrow at
  08:00 ends at 08:00 GMT on 26 October and a manual pause has no deadline.
  Check the exact requests and resume once after each choice. The runner opens
  a malformed computer address directly on Sessions and checks the unavailable
  state before any session catalogue mounts. On Availability, `machines=retry`
  refuses the first read and `machines=missing` omits the machine from a
  successful read. Neither should show Monitor. With `machines=stale`, enable
  builds once. The refresh fails, Retry returns a read-only machine and the
  saved switch stays on. Check there was only one write. With `machines=readonly`,
  enter 65 sessions and a Monday end of 07:00, then enable builds. The next
  read succeeds with read-only access. The limit and end return to 2 and 18:00,
  builds stay enabled and only the builds change was sent. Without that flag,
  enter the same end, switch sessions off and back on, and check both writes
  retain the saved Prague schedule. The runner also holds and refuses writes
  while the session limit or hours are incomplete. With no computer,
  switch from the setup prompt to Done, back to In progress and to Done
  again. Check both an empty history (`state=empty`) and completed tickets
  after the last computer was disconnected (`state=history`). On Done, open
  NES-408, confirm the merged event and read-only placement, then open
  Finish ticket links and check the closed thread. The fixture contract test
  follows every listed ticket to its detail, placement and T3 logs and checks
  that moving one ticket leaves the others alone. Wait for the Dev sidebar’s
  session catalogue to mount, even when hidden on a phone. It refreshes a
  successful T3 snapshot on mount. On Work, check Retry after
  a refused Codex read (`sessions=reported`), a failed T3 read alongside a
  loaded Codex row (`sessions=local`) and a refused second page (`sessions=page`).
  Keep loaded rows visible and never show an empty result for a failed read.
  Repeat the refused second page on Studio Mac's Computer sessions tab with
  Codex selected and in the wide Dev menu with all sources. Both must keep
  the current row and load the older row once on Retry.
  These three fixture modes pause background refreshes by default. Retry must
  issue the second read. Add `&poll=on` to observe normal automatic recovery.
- `admin/e2e/dev-work/restore.mjs` checks a refresh after a successful
  read of T3 sessions. On Work, the Dev menu and Studio Mac’s Sessions
  tab, open Actions for Check webhook logs and simulate a 503. The title
  stays readable, the menu closes, and Show T3 sessions is disabled on
  the computer. Retry restores the controls without opening the menu.
  A 403 must also remove the title. Retry issues just the failed read.
  Neither case should send any change to T3 or the computer.
- `pnpm --filter @nessie/admin test:e2e:dev` keeps the native session checks:
  request cards, refusals (`refuse=<code>`), live changes (`live=1`), the bell
  (`bell=1`), the push switch and quiet hours (`page=notifications`) and
  New session (`start=`). In the mock notification settings, enable quiet
  hours, set Start to 21:45, clear it and tab away. The time should return
  to 21:45 without another write. Clear End, turn quiet hours off and on,
  then change the time zone. Both the switch and zone changes must save
  the complete schedule when enabled. In `checkNotificationRefresh`,
  `page=notifications&loading=preference` holds a change from 19:00 to 19:45.
  Open the Profile section before releasing it. Profile must show 19:45
  after the response with one PATCH in total. Refuse a change to End,
  then edit it again. Both writes must carry the new start and Berlin time
  zone. This covers the web form shared by Profile and Notifications.
  Open `page=watch&conversation=managed&viewFailure=retry`
  at both widths. On the second session read a temporary failure keeps the
  last conversation but hides the connected label and input. With
  `viewFailure=gone` the session is unavailable and no history should show.
  In either fixture Retry restores live input without sending a message.
  Unit tests: `admin/test/dev-live-sessions.test.ts`,
  `admin/test/dev-session-requests.test.ts`, `admin/test/dev-work-data.test.ts`.
- In `admin/e2e/dev/new-session.mjs`, `page=computer&start=ready&options=retry&outcome=busy`
  fails the first options read. Retry opens the way to New session. The test
  chooses `web`, fills the task and subfolder, then fails the refresh. Retry
  must retain all three fields. Offline and removal of `web` must each block
  Start. Only selecting `nessie` and starting should send a request. Check the
  folder in the request and the assistant message, then revoke the offer with
  a 404. The dialog must close. In the refusal case, changing the folder
  must leave the explanation about the folder the original request used.
- In the same fixture, `start=ready&catalog=1&options=claude-only&outcome=busy`
  starts with Claude Code as the only agent. The journey adds Codex to
  the list, removes Claude Code and then restores it. The choice must
  remain Claude Code throughout, with Start disabled while it is missing.
  Removing Claude Code again and explicitly choosing Codex must clear
  Claude's model and effort. The single mock request should name Codex
  in both the agent field and the message.
- On iOS and Android with `DEV_NATIVE_FIXTURE=1`, open Studio Mac → Availability.
  Set Monday's end to 07:00, enable builds and check the fixture's
  `GET /__dev-fixture`. Only builds should change. Confirm the invalid time
  stays on screen. Switch coding sessions off and back on. Monday must end at
  18:00 again. Repeat the invalid edit and POST to `/__dev-fixture` with
  `x-dev-fixture: availability-readonly`. After the next refresh the saved
  times should be read-only. Restore access with `availability-edit` and
  check that the rejected hours stay gone. Neither access change should
  cause another settings write.
- On the installed Dev fixture, enable `DEV_NATIVE_FIXTURE=1 DEV_NATIVE_START_RECOVERY=1`.
  In Studio Mac → Computer sessions, retry the first read and open New session.
  Choose `web`, enter a task, then POST to the fixture's `/__dev-fixture`
  with `x-dev-fixture: remove-folder`. After the next poll, confirm that the
  task remains and Start waits for another folder. Choose `nessie` and start.
  The stub returns 503. The form must stay read-only until Try again returns
  the assistant-busy notice. Only an identical request including the ID gets
  this response. No coding agent or computer is contacted.
  Repeat with `DEV_NATIVE_START_RECOVERY=agent`. With a draft open, use
  `x-dev-fixture: add-codex` then `x-dev-fixture: remove-claude`, allowing a
  poll between them. The first change keeps Claude Code selected. The second
  requires an explicit switch to Codex before Start works.
- Server gates, through Turbo with `DATABASE_URL` exported: `test:dev-t3` on
  `@nessie/api`, `@nessie/worker` and `@nessie/mcp-manage`; `test:dev-machines`
  on `@nessie/api` and `@nessie/executor-manage`.
- In `node admin/e2e/dev-model-preferences/run.mjs`, check `?state=retry` at
  390 and 1280 pixels. The first GET fails. Expect Retry without the computer
  setup link, a claim about edit access, an empty priority table or a prompt
  preview. Retry loads the read-only preferences. A refused refresh keeps
  the previous rows and Retry repeats the GET. Compare with the successful
  `?state=nocomputers` response. Verify the first-read retry in iOS and Android
  Dev → Model preferences with a stubbed request.
- Web Model preferences uses a queue for automatic saves. The native editors
  have an explicit Save action. Run `checkPendingPreferences(page, origin)`
  from `admin/e2e/dev-model-preferences/pending.mjs` at 390 and 1280 pixels.
  The `?state=write` fixture holds the first PUT. Move row 1 down and back,
  delete row 2 and undo, then reset and undo, each on a fresh page. Release
  the request and check that the next PUT restores the exact initial rows
  in priority order at the newly accepted revision. With `&fail=save`, edit
  two notes while the first save is held. Refuse it and check that Retry
  sends both edits once against the unchanged revision. Keep the concurrent
  edit and conflict checks in `admin/test/dev-model-preferences-state.test.ts`.
- Machines and monitor checks: [Dev machines and monitor](../testing/dev-computers.md).
- The phone apps: [native Dev](../testing/dev-native.md) (`node mobile/test/dev-native/run.mjs`,
  `admin/test/native-dev-routes.test.ts`, the Android model and route tests, and the installed journey
  over the Dev fixture).

UI suites stay out of CI ([testing](testing.md)).
