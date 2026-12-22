# iOS Clients verification

Use the installed Nessie debug app on an existing portrait iPhone and landscape iPad simulator. Use synthetic data and record the mobile source revision, admin bundle revision, simulator model and OS with each result. Run one fixture journey at a time because each one resets the same server state.

## Fixture and app

Serve an admin bundle from the revision under test, built with `VITE_API_BASE_URL` unset. The fixture injects a synthetic login and starts at `/comms`. Use the loopback origin for both the WebView and the permitted native credential audience.

```sh
CLIENTS_NATIVE_FIXTURE=1 TABLET_NATIVE_ADMIN_DIST=/absolute/path/to/admin/dist \
  node mobile/test/tablet-native/server.mjs
```

Use the regular Nessie app variant with `EXPO_PUBLIC_NATIVE_CHAT_PREVIEW` and `NESSIE_DEVICE_ADMIN_DIST` unset. Build the debug app with `EXPO_PUBLIC_ADMIN_URL=http://127.0.0.1:6517` and `EXPO_PUBLIC_CHAT_API_ORIGIN=http://127.0.0.1:6517`. Clear Metro's cache when changing the URLs. If the fixture lives on another machine, forward port 6517 to the simulator host's loopback. The fixture uses real navigation and grant publication through the installed bridge. The Dashboard test checks the native accessibility tree, the rendered fixture record and the issued grant's route, audience and synthetic session scope. The return-to-Channels test checks that the WebView becomes usable again and that Channels receives no native grant. Grant diagnostics retain only matched route paths.

## Installed journeys

Generate one runner that includes both device classes.

For an unsigned Debug simulator binary, complete Expo's developer-menu welcome before running the suite. Start Metro with `--no-dev` and pass `TEST_RUNNER_CLIENTS_UNSIGNED_SIMULATOR=1` to xcodebuild. This lets the runner dismiss Expo's specific missing-keychain-entitlement alert for push notifications. The navigation checks use the installed Clients sidebar's accessibility identifier, `nessie.interface.navigation`, and its Clients label.

```sh
node mobile/test/tablet-native/create-ios-project.mjs /tmp/clients-ui \
  mobile/test/clients-native/ClientsFixtureCase.swift \
  mobile/test/clients-native/NativeClientsTests.swift \
  mobile/test/clients-native/NativeClientsPadTests.swift
```

Submit verification through Builderella on the appropriate macOS worker. With Builderella unavailable, run on the simulator host. Supply the existing simulator identifier and a fresh result-bundle path.

```sh
xcodebuild test -project /tmp/clients-ui/NativeTabletTests.xcodeproj \
  -scheme NativeTabletTests -destination "platform=iOS Simulator,id=$CLIENTS_SIMULATOR_UDID" \
  -parallel-testing-enabled NO -resultBundlePath "$CLIENTS_RESULT_BUNDLE" \
  -only-testing:NativeTabletTests/NativeClientsTests \
  -skip-testing:NativeTabletTests/NativeClientsTests/testBeforeDashboard \
  -skip-testing:NativeTabletTests/NativeClientsTests/testBeforeInbox
```

On iPad use `-only-testing:NativeTabletTests/NativeClientsPadTests/testSplitDashboard` in place of the test selectors above. On the base revision select only `testBeforeDashboard` and `testBeforeInbox` on iPhone or `testBeforeSplitDashboard` on iPad. Use matching devices, viewports and appearances for captures.

For large-phone landscape, open the installed app on the existing iPhone Duo simulator in an agent-device session. Start on the signed-in Clients menu with the loopback fixture running. Run the journey once with the regular configuration and once with the direct configuration.

```sh
node mobile/test/clients-native/landscape.mjs "$SESSION"
```

The command uses `agent-device` from PATH or the executable named by `AGENT_DEVICE`. It unfolds the simulator and rotates the active display. It opens the current fixture's conversation from Dashboard, reads its receipt, uses the landscape sidebar, checks the same receipt after rotating back, then leaves Clients through the Channels rail. It returns the simulator to portrait.

The iPhone Dashboard journey forces one team-scoped queue read to fail. It checks that Retry renders Casey Morgan and that requests settle after both the failure and the successful retry. Returning from Channels opens Dashboard with a fresh read. The loopback regression also fetches Casey's JPEG portrait and checks that the fixture can answer the next request. The other iPhone journeys cover an Inbox reply, first-email recovery after sender revocation, contacts, forms and a denied read with retry, calendar, connected mailbox folders and attachment preview, location pagination and Back, a conflicting Outbox edit, read-only channel activity and its reply thread, record-linked follow-up and rescheduling, newsletter draft persistence and native text preview, and lifecycle settings. The iPad journey checks that the Clients and Dashboard columns remain usable while a conversation occupies the detail column.

## Machine checks

When checking Inbox, change the state filter with unsubmitted search text in
the field. The text stays put while rows reload for the selected state. Verify
that the transcript still loads and updates when a secondary read fails, and
that retry restores the affected controls. Check same-page Outbox and
Newsletter filters with a renewed grant, and switch Newsletter content between
editing and preview while a local edit is pending.

Open an Outbox email on an iPhone. It must fill the screen without the tab bar.
Type until the text is longer than the screen: the page scrolls, the caret stays
above the keyboard and the signature moves down with the text. Tap To, leave Cc
empty and tap the message; Cc must go away. Use the formatting bar and the
paperclip above the keyboard. Open an email prepared from an address you do not
answer on, press Send and choose your own address.

`mobile/test/outbox-native/run.sh` does this walk without the installed app. It builds the module's Swift screens, without the Expo module and the A2UI renderer, into a small app with a loopback server, writes and sends one email on an iPhone simulator, and leaves a picture of each step in `mobile/test/outbox-native/.artifacts/shots`. It is also the quickest check that every native iOS screen compiles. It covers the pages only: the tab bar and the bar colours belong to the shell.

Run `node --test mobile/test/clients-native/fixture.test.mjs` to check the loopback HTTP fixture independently. Run `node mobile/test/clients-routes/run.mjs` on a Swift host for Clients route parsing and query preservation. Run `node mobile/test/clients-record-finance/run.mjs` for the Finance authority-change regression after integrating the recovered Finance sources. The standalone Swift sources under `mobile/test/clients-outreach`, `mobile/test/clients-settings-field-recovery` and `mobile/test/contact-form-detail` cover the recovered editor and read-state regressions.
