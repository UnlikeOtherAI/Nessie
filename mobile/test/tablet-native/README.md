# Journeys on the installed app

How to start each journey of the installed iOS and Android app against made-up data. What each one checks stands in
its own guide, linked in the tables.

`server.mjs` is one server for all of them. It listens on `127.0.0.1:6517`, holds one synthetic person and answers the
app's own sign-in, including the renewal that replaces the stored credential each time. Nothing in it reaches a real
account. Never publish it.

## 1. Start the server

Install and build the packages first (`pnpm install --frozen-lockfile`, then
`pnpm exec turbo run build --filter=@nessie/schemas --filter=@nessie/wireframes --filter=@nessie/client-core --concurrency=2`). From the repository root:

```sh
CLIENTS_NATIVE_FIXTURE=1 pnpm --dir mobile exec tsx test/tablet-native/server.mjs
```

It prints its address and the one-off login code. Run one journey at a time, and start the server again before a
journey that changes data. `GET /__tablet-state` lists the last requests, the sign-ins and the renewals.

| Data | Variables |
| --- | --- |
| Projects and agents, for the tabs and the iPad columns | none |
| A project in the tab bar | `TABLET_NATIVE_PROJECT_SHORTCUTS=1`; `TABLET_NATIVE_PROJECT_IDENTITY=emoji` for an emoji instead of a photo |
| Clients | `CLIENTS_NATIVE_FIXTURE=1` |
| A customer whose emails stand beside their agent's messages | `CLIENTS_NATIVE_FIXTURE=1 CLIENTS_SENDER_FIXTURE=1` |
| Channels on Android | `CLIENTS_NATIVE_FIXTURE=1 ANDROID_CHANNELS_FIXTURE=1` |
| Dev | `DEV_NATIVE_FIXTURE=1`; `DEV_NATIVE_SESSION=<file>` serves the coding session in it, `{ session, detail, catalog }`, instead of the example |
| Admin and Finance | `ADMIN_NATIVE_FIXTURE=1`; also `ADMIN_NATIVE_TAB=appearance` for the theme picker |
| Order of the tabs | `APPEARANCE_NATIVE_FIXTURE=1` |
| Project icons in the tab bar | `PROJECT_ICONS_NATIVE_FIXTURE=1` |
| The example person's theme | `NATIVE_THEME=midnight` (dark), `daylight`, or `system` to follow the device, with any of the above |
| An installation without any account | `NATIVE_SIGN_IN=first-run` with any of the above; the server also prints the bootstrap token |

`ANDROID_RESUME_FIXTURE=denied` refuses every renewal: the app must return to its sign-in screen and say why. The other
`ANDROID_*` switches are in [Android end-to-end checks](../../../docs/testing/android-compose-pages.md#end-to-end-checks).

### Or a real server

`../live-server/run.mjs` is for what made-up answers cannot show: documents, drawings, spreadsheets, and two people in one
of them. It starts the real API and worker on a disposable database, with a stand-in model that always gives the same
answer, and a stand-in widget designer that draws one widget and then makes it blue. `LIVE_SERVER_MODEL_BASE_URL` and
`LIVE_SERVER_MODEL_NAME` put a real OpenAI-compatible model in their place. Docker and built packages are needed, so run it on a build machine:

```sh
pnpm install --frozen-lockfile && pnpm --filter @nessie/api run prisma:generate
pnpm exec turbo run build --filter=@nessie/api^... --filter=@nessie/worker --filter=@nessie/mock-llm --concurrency=2
node mobile/test/live-server/run.mjs
```

It answers at the same address as the fixture server and takes the same one-off login code. A code that ends in 1 or 2
signs in a colleague instead. Bring its port to the device's computer with `ssh -N -L 6517:127.0.0.1:6517 <host>`, then
fill it once from there (`ffmpeg` makes the recordings):

```sh
pnpm --dir mobile exec tsx test/live-server/seed.mjs
```

Everything is gone when it stops.

## 2. Build the app

Both platforms need the fixture's origin compiled in. Clear Metro's cache when it changes.

```sh
export EXPO_PUBLIC_ADMIN_URL=http://127.0.0.1:6517 EXPO_PUBLIC_CHAT_API_ORIGIN=http://127.0.0.1:6517
```

- **iOS:** build `ios/Nessie.xcworkspace`, scheme `Nessie`, for the simulator, without `-sdk`. Leave Xcode's ad-hoc
  signing on. The sign-in is stored in the Keychain, which an app built with `CODE_SIGNING_ALLOWED=NO` cannot open. In a
  debug build, dismiss Expo's developer-menu welcome once. If the server runs on another computer, forward its port to
  the simulator's Mac (`ssh -L 6517:127.0.0.1:6517 <host>`).
- **Android:** the Builderella recipe `mobile-android-emulator-app` runs `mobile/test/android-pages/build-emulator.mjs`,
  which sets the origin itself, and keeps the APK for an arm64 emulator. Leave out `--abi` for an x86_64 one.
  Then `adb reverse tcp:6517 tcp:6517`.

## 3. Sign in

On the sign-in screen scroll down to **One-off login code**, enter `nessie-fixture-one-off-login-code-000000000` and
press **Sign in**. The iOS journeys do this themselves. The code works any number of times, and a sign-in survives a
restart of the server.

**Get in** takes the other way, through the system browser and back into the app. Try it once by hand on each platform:
no journey covers it.

## 4. Run a journey

### iOS

Generate one test project from the journey's files, then run it on an installed app:

```sh
node mobile/test/tablet-native/create-ios-project.mjs /tmp/nessie-ui <files>
xcodebuild test -project /tmp/nessie-ui/NativeTabletTests.xcodeproj -scheme NativeTabletTests \
  -destination "platform=iOS Simulator,id=$SIMULATOR" -parallel-testing-enabled NO \
  -only-testing:NativeTabletTests/<class>/<test>
```

`InstalledAppCase.swift`, which signs in, is added to every project. Paths below start at `mobile/test`.

| Journey | Data | Files | Class and tests | Device |
| --- | --- | --- | --- | --- |
| [Tabs](../../../docs/testing/tablet-sidebar-navigation.md) | none | no argument | `NativeTabletTests/testPhoneTabs` | iPhone |
| iPad account sheet and sign-out | none | no argument | `NativeTabletTests/testTabletUserMenu`, `testTabletLandscapeMenu`, `testTabletSignOut` | iPad |
| Project in the tab bar | project shortcuts | no argument | `NativeTabletTests/testProjectShortcut` | iPhone |
| [Clients](../../../docs/testing/ios-clients-native.md) | Clients | `clients-native/ClientsFixtureCase.swift`, `NativeClientsTests.swift`, `NativeClientsPadTests.swift` | `NativeClientsTests` on iPhone, `NativeClientsPadTests` on iPad | both |
| Clients on an unfolded iPhone Duo | Clients | none | `node mobile/test/clients-native/landscape.mjs "$SESSION"`, on a signed-in app | iPhone Duo |
| [Order of the tabs](../../../docs/testing/appearance-navigation.md) | order of the tabs | `appearance-native/NativeAppearanceTests.swift` | `NativeTabletTests/testAppearanceNativeTabs` | iPhone |
| Project icons | project icons | `appearance-native/NativeProjectIconsTests.swift` | `NativeTabletTests/testProjectIcons` | iPhone |
| [Live progress](../../../docs/standards/live-progress.md) in Settings | any | `live-progress-native/LiveProgressSettingsTests.swift` | `LiveProgressSettingsTests` | iPhone |
| [Channels toolbar](../../../docs/navigation/native-stack.md) | Clients | `phone-channels-toolbar/PhoneChannelsToolbarTests.swift` | `PhoneChannelsToolbarTests` | iPhone |

The two files of `appearance-native` declare the same class: give each its own project.

### Android, Dev, Admin and Finance

These are walked by hand or with `agent-device`. Sign in as above, then follow the guide:

- Channels, Clients, Mail and Calendar on Android:
  [Android end-to-end checks](../../../docs/testing/android-compose-pages.md#end-to-end-checks)
- Dev on both: [ticket and machine checks](../../../docs/testing/dev-native.md#ticket-and-machine-checks)
- Admin on both: [native Admin](../../../docs/done/2026-12-21-native-admin.md)
- Finance on both: [native Finance](../../../docs/testing/finance-native.md)

The app opens on its first section, whichever data the server holds. Go on by its tabs and menus.

## Checks without a device

```sh
node --test mobile/test/clients-native/fixture.test.mjs mobile/test/tablet-native/sign-in.test.mjs
pnpm --dir mobile exec tsx test/tablet-native/sign-in.check.mjs
```

The first two start the server and use it as the app does. The last parses its sign-in answers with the schemas of
`@nessie/schemas`. The Builderella recipe `mobile-check` runs all three.
