# iOS Clients verification

Use the installed Nessie debug app on an existing portrait iPhone and landscape iPad simulator. Use synthetic data and record the mobile source revision, admin bundle revision, simulator model and OS with each result. Run one fixture journey at a time because each one resets the same server state.

## Fixture and app

[Journeys on the installed app](../../mobile/test/tablet-native/README.md) says how to start the server, build the app and sign in. These journeys use the Clients data (`CLIENTS_NATIVE_FIXTURE=1`) and sign in by themselves.

`/__clients-fixture` reports what the app read and wrote. Its `reads` list every address below `/api/v1/comms/` that was asked for, so a journey can check that a mailbox or a folder was opened by the app itself. Each journey resets the data before it starts.

## Installed journeys

Generate one runner that includes both device classes.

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
  -only-testing:NativeTabletTests/NativeClientsTests
```

On iPad use `-only-testing:NativeTabletTests/NativeClientsPadTests/testSplitDashboard` in place of the test selectors above. Use matching devices, viewports and appearances when captures are compared with another revision.

For large-phone landscape, open the installed app on the existing iPhone Duo simulator in an agent-device session. Start on the signed-in Clients menu with the loopback fixture running.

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
