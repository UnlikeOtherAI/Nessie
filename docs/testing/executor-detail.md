# Executor management verification

A computer's page owns Overview, Agents, People, Sessions and Activity. People follows
[executor sharing](../standards/executor-sharing.md). There are no capability
review badges or review dialogs on the admin assignment path.

For a standalone example, open `/e2e/executor-detail/index.html?sample=1`.
It serves Studio Mac from the same in-memory responses as the browser journey.
Check Overview, the Product switch under People and Fix the login redirect
under Sessions. Reload to reset changes. Omit `sample` for tests that supply
their own network responses.

## Access recovery

In the installed Admin fixture, set `ADMIN_NATIVE_COMPUTER_RECOVERY=access`
with `ADMIN_NATIVE_FIXTURE=1`. On Computers, Studio Mac starts with the menu
of a named administrator. Refresh the list once. The row should name Robin
King as the person who shared it and have no menu. Refresh again for a
temporary error. **Try again** restores the team summary and a closed menu.
**Just me** is absent throughout. The web computer-access journey checks the
same loss and restoration while the menu is open at all three widths.

Run `test:e2e:executor-pairing` with its synthetic answers, never a real code.
On a reused machine, retry the refused sharing read. Marek is already an
administrator, so he cannot be added again and **Only me for now** is absent.
On a new machine, retry the failed directory, select the team and Marek, and
save twice. The team grant is sent once. A refused person grant is sent twice.
A successful person grant with a lost response is sent once.

For the installed app, set `ADMIN_NATIVE_FIXTURE=1` and
`ADMIN_NATIVE_COMPUTER_PAIRING=1` on the tablet fixture. Add a computer with
the synthetic digits `01234567`. Continue after Studio Mac reconnects. Retry
the refused read, check that Robin King cannot be added again, then choose
the team and Marek Novák. After the refusal the team stays checked and locked.
Save again without reselecting Marek. Only the pending change can succeed.

On a fresh tablet fixture with the same flags, add `ADMIN_NATIVE_PAIRING_RECOVERY_MS=4000`.
On iOS and Android, enter the synthetic digits above and choose Continue. Try editing the
code and using the form’s Back button during the check. Both stay disabled. The first
check fails. Edit a digit to dismiss the error, restore it and retry. Confirm Studio Mac
and the selected team. During Connect, the option to use a different code stays disabled.
The first connection fails and both options become available again. Retry Connect and
check that the same computer reconnects. Use a fresh fixture for each platform.

Use the standalone sample only. Append `&readFailure=agents` or `&readFailure=sharing`.
Overview and the matching Agents or People tab show the same failed read.
Retry restores the control on that tab. With `agents-refresh` or
`sharing-refresh`, enable Scout or Everyone in Product once. The sample accepts
the change and refuses the next read. Retry shows the saved switch on.
`test:e2e:executor-detail` checks that each change was sent only once.

With `&readFailure=access`, first open Sessions to see the owner's Close action.
On People enable Everyone in Product. The sample refuses the next access check.
Retry restores People for a reader. Sessions still lists Fix the login redirect
without Close. No session action is needed.

For native iOS and Android, use the tablet-native fixture with
`ADMIN_NATIVE_FIXTURE=1 ADMIN_NATIVE_COMPUTER_RECOVERY=1`. In Admin → Computers
open Studio Mac and enable Studio assistant on Agents. Retry the failed read.
Repeat on People with the team switch. Each switch disappears during its error
and returns enabled. The fixture contract is in `mobile/test/tablet-native/sign-in.test.mjs`.

## Desktop companion

`test:e2e:executor-companion` uses the same simulated Desktop bridge as
`/e2e/executor-companion/index.html?scene=recovery` in a browser. After the
first status read fails, Retry should show the running computer. Stop once.
While the shell reports a pending stop, Start and Stop must be absent and
Forget disabled. Fail the next status read, retry and confirm that Start and
Forget are available. Advance the clock again and check that reads have
stopped and the shell received exactly one command, Stop for this computer.

## Other detail flows

Run pnpm --filter @nessie/admin test:e2e:executor-detail on the worktree's
fixed ports. The real page (`ComputerDetailContent`) is exercised headlessly at
1280 and 390 pixels: it opens on Overview, with what the signed report in force
allows in words and no raw status or operation name on screen, its local apps'
status, renaming by pressing its name in the title (which writes
`PATCH /api/executors/:id` on Enter and says so on the status line) and the local AI
models dialog with its nested confirmation; Agents writes the one grant; on
People, a person found through the recipient bar receives use/admin access, a
project receives use access, the current team has one switch, and each action
applies without a confirmation dialog; Sessions closes a running session;
Activity shows recent work with its conversation link and standing ticket
access — each ticket trigger's policy that runs on a private machine with the
tickets working there, or the one ticket that holds the machine, linked to its
board ([ticket-work-machine-access.md](../standards/ticket-work-machine-access.md)
→ "What the screens show"); and the Turn off or remove menu prepares
Disconnect for its confirmation. A project's Settings › Computers reuses the
inventory table and opens the same machine page. Screenshots are in
`e2e/screenshots/executor-detail/` unless `NESSIE_FORMS_ARTIFACTS_DIR` points elsewhere.

`test:e2e:executor-coding-sessions` and `test:e2e:executor-lease` drive the
same page's Sessions tab (Close, View, ticket work, Apps in use and End).
`executor-coding-sessions` serves the shared per-source catalog, checks the
source on entry to the viewer and separates the session rows from the private
management report. It covers terminal updates, adding and removing a viewer,
revocation, external Codex sessions, and Load more across 203 rows in the
all-computers catalog. A catalog row alone must never confer Close.
Open the session before the computer has reported its open sessions.
The terminal can update, but there must be no management report read or
Close button. On a reported session, refuse the next access refresh and
check that Close disappears while the terminal stays visible. Restore
access and check that Close returns without posting a command.

In the installed Admin fixture, set `ADMIN_NATIVE_COMPUTER_RECOVERY=unchecked`
and open Studio Mac → Sessions. Expect the message that the computer has
not reported its sessions yet. No request to the management list should
appear. With `ADMIN_NATIVE_COMPUTER_RECOVERY=sessions` both working sessions
are visible. Only **Review the login form** should offer Close. Leave the
button untouched. Repeat on iOS and Android.

At 390 px the web fixture uses the phone team switcher's layout beside Back and the computer
icon. Check that the Workstation heading is visible before opening a session.
`test:e2e:computers-home` draws it over its model with `?screen=computer`, for an
administrator and for a reader who may only use the computer (`access=team`).
In Sessions, filter to Codex, reload the empty result, then choose Claude and All.
The linked ticket reappears on the same computer. The catalogue reserves `page`
for pagination and clears it when the source changes.
In the standalone `?sample=1` example, switch from All to T3, Claude, Codex and
back to All. The empty T3 and Codex results apply only to the chosen source.
Neither should show the private T3 switch. Claude and All show Fix the login
redirect. With `&readFailure=t3`, the first T3 read fails. With
`&readFailure=t3-refresh`, switch from All to Codex then T3 to fail the refresh
after an empty read. Check Retry in both cases and the empty result after Retry.
These two failure samples suspend automatic foreground and timer refreshes
so the failed read stays visible. Add `&poll=on` to observe automatic recovery.
For the installed Dev fixture, enable `DEV_NATIVE_SESSION_FILTERS=1` alongside
`DEV_NATIVE_FIXTURE=1`. Open the shared Maxis computer's sessions. T3 shows
no active sessions, without saying the feed is off. Codex and Claude explain
their empty lists. Studio Mac still lists Review the print proof under T3.
The common session table's failed next page is covered by the
[Dev sessions journey](dev-work-and-sessions.md#verification). Retry requests
the same source and cursor while keeping earlier pages visible.
The same journey opens the cross-computer Sessions page with an empty retained
directory. It checks a delayed local read, refusal, Retry, a successful empty
read and a connected computer waiting for its first T3 snapshot.
`admin/test/computer-page-data.test.ts` pins how API answers become the
page's model.

The executor-manage database suite proves authorization, project-scoped runtime
use, team administrators' conditional visibility, membership removal,
revocation fences and the rename's manage check. Browser fixtures establish
layout and interaction, not native installation or signed daemon connectivity.
