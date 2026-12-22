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
  the page's table against the Swift one and the router, the tabs that stay the
  page's, and which shells are handed Dev.
- `pnpm --filter @nessie/mobile test` includes `android-ui/dev-routes.test.ts`
  and `android-ui/dev-model.test.ts` (addresses, wording, a machine's settings)
  and the `nativeDev` cases in `src/lib/native-shell.test.ts`.
- `pnpm lint:navigation-surfaces` and `pnpm lint:translations` keep the string
  catalogue and Android's copy in step.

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

### Ticket and machine checks

The Dev fixture answers the page and the app over one loopback origin with the
web suite's mock tickets, sessions and machines (`admin/e2e/dev/work-data.ts`).
Writes change its copy, so a pause, a limit and a pin show their result.

```sh
pnpm --filter @nessie/admin build          # VITE_API_BASE_URL unset
cd mobile
DEV_NATIVE_FIXTURE=1 TABLET_NATIVE_ADMIN_DIST="$PWD/../admin/dist" \
  npx tsx test/tablet-native/server.mjs    # http://127.0.0.1:6517, starts at /dev
```

`GET /__dev-fixture` reports the writes it received and each machine's pause and
settings. `POST` with the header `x-dev-fixture: reset`, `empty` or `filled`
resets it, or switches the "no computer connected" state.

Build the debug app with `EXPO_PUBLIC_ADMIN_URL` and
`EXPO_PUBLIC_CHAT_API_ORIGIN` set to `http://127.0.0.1:6517`, and start Metro
with the same two values.

- **iPhone and iPad:** leave `EXPO_PUBLIC_NATIVE_CHAT_PREVIEW` unset, so the
  build behaves as a released one. Build with `xcodebuild -workspace
  ios/Nessie.xcworkspace -scheme Nessie -destination id=<simulator>` and no
  `-sdk` flag: forcing the simulator SDK also forces it on the A2UI build tool,
  which must run on the Mac.
- **Android:** set `EXPO_PUBLIC_NATIVE_CHAT_PREVIEW=1` for Metro, and forward the
  two ports (`adb reverse tcp:6517 tcp:6517`, `adb reverse tcp:8082 tcp:8082`).
  In a debug build, hide Expo's floating tools button (its dev menu, **Tools
  button**): it sits over the bar's trailing control.

The journey: Dev's menu, its **T3 Sessions** section opened and closed, Work (In progress and Done), a ticket that needs you,
its session's log with a tool's output, Back to the menu; Machines, a paused
machine, Resume work, Pause all work, Sessions at once, a switch, a day's hours;
the Monitor tab (the page, in the same stack) and Back; a ticket's machine under
Where it runs; Work with the fixture `empty`. After each write, read
`/__dev-fixture`. On an iPad, check that Work is the first detail beside the
list.

The fixture is not the API: it proves the screens, the handoff and the requests
the apps send. The endpoints themselves are covered by the server gates in
[the Dev section](../standards/dev-section.md#verification).
