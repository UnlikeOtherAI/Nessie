# Native Dev verification

The phone apps draw the [Dev screens](../standards/dev-section.md#in-the-phone-apps),
including Builderella and DeepTest ticket progress. Run these checks before
review. They run outside CI.

## Without a device

- `node mobile/test/dev-native/run.mjs` compiles the production iOS route
  matcher and settings model and runs their examples, type-checks every
  `Dev*.swift` for the iOS simulator against stand-ins for the rest of the app,
  and checks that every string a screen names is in `Dev.xcstrings`. The Swift
  client also sends an encrypted request to a Node fixture, which reads the
  request and returns a compressed response for Swift to verify. This check
  needs macOS with Xcode.
- `pnpm --filter @nessie/admin exec node scripts/run-tests.mjs unit "test/native-dev-routes.test.ts"`:
  the shared address table against the Swift one and the router, and what an
  older phone is handed.
- `pnpm lint:navigation-surfaces` and `pnpm lint:translations` keep the string
  catalogue in step with the admin's words.

## On a simulator or emulator

### Dashboard checks

In the Android pages probe, open `nessie-pages-probe://dev`. The sample
controller is local to the probe. Choose Builderella and Print studio. A
rejected sign-in must leave the queue hidden. Use the sample value `demo`,
open Queue and Proof build, then check Logs and Artifacts. The fixture
returns “Page one printed.” and `preview.pdf`. In the probe only, dismiss
the cancel confirmation once, then confirm and check that the result
changes to Cancelled. Back should return to Dev.

Open DeepTest and expand Proof reader to see the progress of SEC-85. Open
the signed agreement and check its Scope section. In an app connected to a
test team, also verify that switching teams clears the selection, a locked
project directory hides tickets and a failed fleet refresh offers a retry.

### Find and read a T3 Code session

On both platforms open **Dev → Sessions** below **Machines** with sessions on two computers. Check the badge for sessions that need you. Go Back to Dev and confirm that Work and Machines are still reachable. Open Sessions again. In the installed-app fixture, search for `fix/cart`, switch to Studio Mac for an empty result and clear the search. Filter by project and check the 17 archived editions under Store. On a computer you can manage, swipe a row for Settle and Snooze. A read-only row must offer no swipe changes. Switch teams and check that the prior search and rows are gone.

Compare project initials in the menu and Work list with T3 Code. Check that an explicit icon colour wins, repeated projects keep their colour across statuses and filters, and emoji keep their artwork. Check an older row with initials and no colour as well.

Open a session marked **Input** while a run is active. Check that the header also shows **Input**. Check files and changes from the header, then dismiss the sheet. Tap the provider icon to choose a model. Type a draft and hold Send to check the queue action. Dismiss the menu without sending. Leave the session, return and check the draft survives. Clear it, stop the run and reopen the model picker to verify the selection. Read across a user message and a Markdown reply, copy the reply, scroll back and tap the down arrow to reach the latest message. Check that multiline user bubbles end at the trailing margin. In a fresh running session use **+ → Queue**, retry the simulated lost receipt and check that only one queued message arrived.

### Follow work and switch computers

Use the installed app with `DEV_NATIVE_FIXTURE=1` on both platforms. Open **Fix the cart total after a discount** and type an unsent draft.

1. Open the finished turn and the two-command group. Expand the failed command, then close the group and check the same line stays in view. Open the running turn and scroll within the large group without moving the whole conversation.
2. Open **Read 1 thread**. Check the two thoughts and the T3 tool in order. Tap the tool for its output, then its arrow for **Review the print proof** on Studio Mac. Go Back. In the reply, check the two project marks and current titles. **ST** stays with **Check the cart total** and **LA** with **Review the print proof**, even when the text wraps. Tap each link, then tap the wrapped cart notification. The cart review is read-only. Back should restore the draft. Copy the reply and check the original links are intact.
3. Close the turn. Tap the agent count and open the live remote child. Check the completed local child as well. Open **+ → Computers** and pin Studio Mac. It should move above Maxis. Open the arrow beside Studio Mac. Check its session count, tap **Refresh**, then close and reopen the picker. The pin should remain. Choose Studio Mac, search for the proof and open it. Check that the original session still shows its own project and draft on return. Unpin Studio Mac. The headings disappear when there are no pins. No pin operation should send a session write. Switch team and account to check that each list has its own pins.
4. Tap the model, star a model from another account and reopen the picker. Check the star in Favourites. Remove it and check again. With Favourites still open, change the computer’s favourites and check the list updates without another write from the phone. In the model search, type **Opus**. The two accounts should have distinct initials with room between the icon, selection control and model name. A screen reader should announce the chosen account in the composer and the agent count only once. The Studio Mac example uses the older provider list and must offer no local favourites. Repeat on the main example with `DEV_NATIVE_OLD_COMPUTER=1` and `NATIVE_THEME=midnight`.
5. In the example ticket's implementation log, open the linked session and check Back. Other logs without a matching computer and thread stay readable without a console shortcut.

Use the fixture server’s `POST /__dev-fixture` with the `x-dev-fixture` header for changes from another device. Send `proof-offline` and refresh the expanded Studio Mac row. Check that it keeps the last session and shows when the list was updated. Send `proof-online` and refresh again. In the main conversation, send `rename-proof` and leave the reply visible. The printed proof link should change to **Verify the printed receipt** on the next list refresh, within 30 seconds. Send `reset` to restore the examples.

### Scroll through a T3 Code session

Open `nessie-pages-probe://dev/history` in the Android probe. The print proof
has 48 numbered messages in three overlapping pages, then a question.
Check that it opens at the question. Scroll towards the start without
tapping **Earlier messages**. Read across 33 and 17. Both should occur once,
in order, and the message in view should stay put when a page arrives.
After the next poll, scroll to 1 and check the earlier button is gone.
On iPhone, use the same sequence on a long local T3 session under **Dev**.
Fling to the very top while a page is loading. Note the first message's
position. Check that it stays there both when the earlier button remains
and when it disappears on the last page. With single-message pages that
fit on screen, one swipe should load up to four pages and then pause.
The web equivalent is `node admin/e2e/t3-session-surface/run-local.mjs`.
It checks both viewport widths, overlapping pages, the reading position,
and retry after a failed page.

The companion journey in `admin/e2e/t3-session-surface/run.mjs` drops one
message response, reloads the page and retries. Both submissions must carry
the same id and text. Check the receipt for that id. An accepted receipt
with `input_queued` says “Studio Mac queued the message.” Reloading an
unknown outcome must leave Send disabled and make no further submission.

### Ticket and machine checks

The Dev fixture answers over one loopback origin with the web suite's mock
tickets, sessions and machines (`admin/e2e/dev/work-data.ts`).
Writes change its copy, so a pause, a limit and a pin show their result.

Start it with `DEV_NATIVE_FIXTURE=1`, build the app and sign in as described in
[Journeys on the installed app](../../mobile/test/tablet-native/README.md). Dev is
one of the tabs or stands under **More**.

`GET /__dev-fixture` reports the writes it received and each machine's pause and
settings. `POST` with the header `x-dev-fixture: reset`, `empty` or `filled`
resets it, or switches the "no computer connected" state.

Build the debug app with `EXPO_PUBLIC_ADMIN_URL` and
`EXPO_PUBLIC_CHAT_API_ORIGIN` set to `http://127.0.0.1:6517`, and start Metro
with the same two values.

- **iPhone and iPad:** build with `xcodebuild -workspace
  ios/Nessie.xcworkspace -scheme Nessie -destination id=<simulator>` and no
  `-sdk` flag: forcing the simulator SDK also forces it on the A2UI build tool,
  which must run on the Mac.
- **Android:** forward the
  two ports (`adb reverse tcp:6517 tcp:6517`, `adb reverse tcp:8082 tcp:8082`).
  In a debug build, hide Expo's floating tools button (its dev menu, **Tools
  button**): it sits over the bar's trailing control.

The journey covers Dev’s menu, **Sessions** and Back, Work (In progress and Done), a ticket that needs you,
its session's log with a tool's output, Back to the menu; Machines, a paused
machine, Resume work, Pause all work, Sessions at once, a switch, a day's hours;
the Monitor tab and Back; a ticket's machine under
Where it runs; Work with the fixture `empty`. After each write, read
`/__dev-fixture`. On an iPad, check that Work is the first detail beside the
list.

The fixture is not the API: it proves the screens and the requests
the apps send. The endpoints themselves are covered by the server gates in
[the Dev section](../standards/dev-section.md#verification).
