# Mobile app — push, TestFlight, Android

Chapter of [Running the Native Apps](overview.md).

The iOS and Android apps draw every screen themselves. There is no web page and no web engine behind them, and
`pnpm lint:no-web-engine` fails when one comes back. The one exception is Kelpie, the browser that agents drive
(`mobile/modules/nessie-kelpie`). It never shows Nessie's own screens.

- **The app core** (`mobile/src/core`, TypeScript on Hermes) owns the session, the history of each tab, the sections,
  theme, language, badges, push and links. See [the native stack](../navigation/native-stack.md).
- **The screens** are SwiftUI and Compose in `mobile/modules/nessie-chat`. Admin screens draw the models of Admin's own
  React controllers, which run in Hermes through `mobile/src/admin-host`.
- **Web pages for people outside Nessie**, such as public forms and shared links, open in the system browser.

Phones installed before the app core still load the hosted admin in a page. What it says to them is in
[the native shell contract](../navigation/native-shell.md).

**Launch.** One native launch screen shows the centred app icon on the dark brand ground (`#07152C`). The last Channels
menu, theme and tab order are kept on the device as display data, without credentials or message bodies
(`ChannelsHomeCache.swift` on iOS). The launch screen fades straight into that menu while the session is restored.
Signing out clears it.

**The server.** `ADMIN_URL` in `mobile/src/app-variant.ts` is the address of the web app that belongs to the server.
The app reads links, sign-in returns and the API origin from it. It loads nothing from there.

- **dev** → `DEV_ADMIN_ORIGIN` in `mobile/src/lib/variant-identity.ts`. Set it to your Mac's LAN address. The admin's
  Vite server there passes `/api` on to the API.
- **prod** → `https://app.nessie.works`, or the family app's own address.

`EXPO_PUBLIC_ADMIN_URL` replaces both, and `EXPO_PUBLIC_CHAT_API_ORIGIN` names an API on another origin.

**Tabs.** An iPhone shows the first four sections and More. Android shows up to five in `NessieTabBar`, with More in
the fifth place when there are others. An iPad has a column for the sections, an unfolded iPhone Duo a rail on the
side. The person's own order decides which sections come first.

**Attachment downloads.** Native screens hand a file to the system themselves. Admin screens use the file export of the
[shell contract](../navigation/native-shell.md#file-export), up to 64 MiB. Android saves through the system folder
picker. iOS offers the share sheet and Save to Files.

**Links out of the app.** Meeting links open in the system browser: Google Meet, Microsoft Teams and the Jitsi host of
`EXPO_PUBLIC_JITSI_DOMAIN` (default `meet.jit.si`). Set that variable to the same host and port as `NESSIE_JITSI_DOMAIN`
for a self-hosted Jitsi. Links to other sites open in the system browser, or in its view over the app.

**Sign-in and accounts.** Sign-in opens the system browser and returns to `nessie://auth/callback`, or
`nessie-family://auth/callback` for the family app. Cancelling it restores the buttons without an error. The refresh
credential stays in the Keychain or the Android Keystore (`mobile/modules/nessie-session`). Switching to a team asks the
server and replaces the session; the browser opens only for a new account or a team that wants a new proof. Consent for
Gmail, Google, Microsoft, Slack and other connected apps also uses the system browser. Coming back is a reason to read
the connection again, never proof that it was granted.

**One-off login code** on the sign-in screen takes the one-off code or `{url,token}` JSON created on a signed-in UOA
device. Codes expire after 30 minutes, work once, and are invalidated by Renew. See
[debug login](../standards/debug-login.md).

**Feedback without motion access.** The app does not subscribe to accelerometer data, so iOS never asks for “Motion &
Fitness Activity”.

**Expo Go cannot host the app**, because it has native modules of its own. You need a prebuilt build: `npx expo prebuild`
regenerates `mobile/ios` and `mobile/android` with autolinking. An iOS build for a phone needs Apple Developer signing;
Android uses the signing setup below.

For **developer work only**, start the local admin/API and build a development
client. This is deliberately a different path from putting a working Nessie
app on someone's phone: it opens the Expo launcher and needs Metro while it is
being used.

```sh
# 1. Run the API and the admin that passes /api on to it; the admin must be LAN-reachable.
pnpm dev                      # API :5454, admin :5455

# 2. Build + install a Metro-dependent development client:
cd mobile
npx expo run:ios --device     # prebuild + pods + build + install + launch + Metro
```

On Xcode 26 the Expo installer can hang at "Connecting to device". If so, build
and install manually after `expo prebuild`:

```sh
cd mobile/ios
xcodebuild -workspace Nessie.xcworkspace -scheme Nessie -configuration Debug \
  -destination "id=<DEVICE-UDID>" -allowProvisioningUpdates build
# then locate Nessie.app from the build log and install through the identity check:
node ../../scripts/install-ios-device.mjs --device <DEVICE-UDID> --app <path/to/Nessie.app>
```

### Direct device deployment requests

When someone asks to deploy a Nessie build to a named physical phone, tablet,
or other device, the requested outcome is **build, install, and launch on that
device**. Uploading an artifact or sending an installation link is not a
completed deployment.

For a connected iPhone or iPad, build the `device` profile, retrieve
the resulting archive, and install and launch its `.app` through
`node scripts/install-ios-device.mjs --device <DEVICE-UDID> --app <path/to/Nessie.app>`
from the repository root. The installer verifies the artifact identity, Apple
team and installed app inventory before calling `devicectl`. If legacy Nessie
(`com.km.nessie`) is installed, it refuses an ambiguous update, including when
both apps are present. They have separate login storage. Follow
[iOS device updates](../testing/ios-device-updates.md) to select an existing
current app or perform an explicitly requested identity migration.
For Android, use the locally signed APK and launch
`com.unlikeotherai.nessie`. Confirm that the exact device is connected and
provisioned before the build; if it is unavailable or cannot accept the
signature, report that concrete blocker instead of treating an artifact URL as
the handoff.

Unless the request explicitly asks for Metro hot reload or an Expo development
client, an Android physical-device deployment uses the local signed release
APK. iOS currently uses its `device` EAS profile until Apple distribution is
ready to migrate. Both launch the normal Nessie app directly. The
`development` profile opens the Expo development launcher and is not a
substitute for a usable app deployment.

Treat the deployment as complete only after verifying all of the following:

1. The target is the intended physical device (match its hardware UDID and
   model, not only its friendly name) and the signing profile includes it.
2. The installed app is the build just produced, then it is terminated,
   launched in the foreground, and remains running.
3. A device screenshot shows the requested Nessie application screen. A
   successful install/launch command, a shared bundle ID, a TestFlight screen,
   or the Expo development launcher is not visual confirmation of the deployed
   app.

### Existing Android toolchain on dictator

The Mac's existing Android installation was verified on 2026-09-29 by a
successful Gradle `app:assembleDebug` build. The SDK lives at
`$HOME/Library/Android/sdk`, and Android Studio bundles Java at
`/Applications/Android Studio.app/Contents/jbr/Contents/Home`.
The bundled runtime is usable even when `/usr/bin/java` reports that no Java
runtime is registered with macOS. Discover and use these paths before
installing another SDK or JDK:

```sh
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
java -version
adb version
emulator -list-avds
```

Use the existing SDK and a suitable existing emulator. Ubuntu's usual SDK
location remains `/home/umac/Android/Sdk`; follow the LAN host-selection rules
and report the host that actually built the APK. Release signing still follows
[the Android signing standard](../standards/build-and-release.md#android-signing).

### Simulators & emulators (headless verification)

```sh
cd mobile
# iOS simulator (boot one first, e.g. iPhone 17 Pro):
npx expo run:ios --port 8082            # --port avoids the faces-metro clash on 8081
# Android emulator (boot an AVD first):
adb reverse tcp:8082 tcp:8082
npx expo run:android --port 8082
```

These commands build a development client and start Metro. The client honours
the selected Metro port; if the launcher appears, choose the running Nessie
development server. Do not use this path for a self-contained phone delivery.

Metro shares the data-volume fsevents problem (see Dev mode), so after editing
RN source restart it with `--reset-cache` for the change to be served.

The build outputs land at `/tmp/gpteen-xcode2/Prod/Debug-iphonesimulator/Nessie.app`
(iOS sim) and `mobile/android/app/build/outputs/apk/debug/app-debug.apk` (Android).

The app signs in on its own screen with the providers the server offers. A local
email and password account can be made there on an empty installation, but signs
in again on the web page only. ATS allows the dev LAN `http://` origin via
`NSAllowsLocalNetworking` in `mobile/app.json`.

### Mobile navigation

Each tab keeps its own history. Choosing a tab opens where the person left it; choosing it again goes back to its first
screen. Pushes, pops and the edge swipe are the system's, and Back on Android follows the same history. A direct link
opens with its parents beneath it, so Back stays inside Nessie. See [the native stack](../navigation/native-stack.md).

- **Phone orientation** follows the physical display, not the length of a
  handset or its current window. iPhones and Android phones whose screen's
  shorter edge is under 600 logical points are locked upright in portrait;
  this includes Max-class phones and foldable cover displays. Tablet-sized
  displays and unfolded inner displays with a shorter edge of at least 600
  logical points may rotate. Folding back to the cover display restores the
  portrait lock. iPad keeps its system orientation policy. An eligible iPhone
  inner display in landscape has room for two columns. In Clients the menu
  stays beside the detail, including Mail and Calendar, and rotating back to
  portrait continues on the same screen. Other sections use the full width.
- A project selected from the phone **Projects** list opens its PM **Board**
  columns by default. A project selected from the **Channels** list still opens
  the project overview because that entry point supplies conversation context.
  Selecting a Knowledge space or product document view uses an addressable
  child route and pushes the shared Knowledge workspace over its list.
- A conversation's Details are addressable at
  `/channels/:channelId/info` (a section in `?section=`), with People at
  `/members` and Add people at `/members/add`. This gives a cold deep link the
  same deterministic Back path as an in-app navigation sequence.
## iPhone Dev Build And Direct APNs Push

Nessie sends iOS notifications **directly from its own worker/API to APNs**. It
does not use Expo Push. After sign-in the app registers its raw APNs token with
the open account and team (`mobile/src/core/services/push.ts`). A tapped
notification opens the exact message. On a cold launch the core holds that
address until the session is ready, then opens it with its parents beneath it
(`mobile/src/core/links/router.ts`). It waits while the person writes. Direct
APNs routing data is carried in the top-level `body` object: Expo reads that
remote `userInfo.body` as `NotificationContent.data`.

### Simulator deep-link replay

Push the maintained fixture to an installed, signed-in app to check a notification tap without waiting for an agent. It
has the same data shape as production. Change its channel, thread and message ids to ones the signed-in person can open.

```sh
xcrun simctl push <simulator-udid> com.unlikeotherai.nessie mobile/test/fixtures/cold-deeplink.apns
```

For the cold case, terminate Nessie before sending and tap the system banner. For the warm case, leave Nessie on another
screen. Both must open the reply thread the fixture names.

Before a real-device build can receive pushes, an Apple Developer Account
Holder or Admin must do the one-time Apple portal setup for
`com.unlikeotherai.nessie`:

- Enable the **Push Notifications** capability on the App ID.
- Create an APNs **Authentication Key** (`.p8`) with its Key ID. Download it
  once and put it in the platform secret-management process; Apple does not
  allow it to be downloaded again.
- Record the Apple Team ID and use `com.unlikeotherai.nessie` as the APNs
  topic. The `.p8` key replaces APNs certificate files; it is valid for both
  sandbox and production hosts.

The application configuration includes Expo's `expo-notifications` plugin.
After `npx expo prebuild --platform ios --no-install`, confirm Xcode generated
`ios/Nessie/Nessie.entitlements` with `aps-environment`. Xcode's automatic
signing must use the Apple team whose App ID has the capability above. The
committed `mobile/app.json` pins Expo's `ios.appleTeamId` to that team so a
fresh prebuild keeps the same signing owner. The development profile reports
`sandbox` with its device token; the standalone `device`, TestFlight, and App
Store builds report `production`, and Nessie records that environment per token
so both can coexist.

The remaining prerequisites are:

- Apple Developer Program membership for device provisioning and the portal
  actions above.
- An Expo/EAS account for remote builds (optional for a local Xcode build).
- The `extra.eas.projectId` value in `mobile/app.json` filled by `eas init`.
- The `owner` value in `mobile/app.json` replaced with the Expo account name.

### Android FCM prerequisite

Android uses the same in-house sender, but Firebase issues the raw FCM token.
Use the existing Google Cloud project `nessie-509313` as the production Firebase
project for every Nessie organisation; the worker selects registered recipients
by organisation and user. Its Firebase Android app must use
`com.unlikeotherai.nessie`.

The project is under the business Google Cloud organisation and currently uses
a Blaze free trial ending 21 December 2026. Firebase lists FCM and Crashlytics
as no-cost products on both Spark and Blaze, including production use. The
project needs no paid Firebase features for this flow. Other Google Cloud
services on Blaze can incur charges; avoid enabling them for push or crash
reporting. The current iOS bundle was registered on 23 October 2026;
its local client file remains outside Git.

1. In Firebase Console, add Firebase to `nessie-509313`, add its Android
   app, and download `google-services.json` to `mobile/google-services.json`.
   That file is ignored by Git because it contains a client API key. The
   `android.googleServicesFile` setting in `mobile/app.json` passes it to Expo
   prebuild. The Android release script refuses to build if the file is absent
   or names a different package.
2. Enable the Firebase Cloud Messaging HTTP v1 API. Give a dedicated service
   account the Firebase Cloud Messaging API Admin role on that project, then
   upload its private-key JSON through **Admin › Advanced › Mobile push setup**.
   Nessie validates the
   OAuth exchange and stores the key in its encrypted server-side secret store;
   never put it in Git or Expo credentials. Confirm that the project ID shown
   on the admin page matches `project_info.project_id` in the client file.
3. For the `direct-download-release` GitHub environment, set
   `NESSIE_ANDROID_GOOGLE_SERVICES_JSON_BASE64` to the base64-encoded client
   file. The release job decodes it only on the runner before Expo prebuild.
   Local builds read the ignored `mobile/google-services.json` directly.
4. Install a newly signed APK on an Android device with Google Play services,
   sign in with a renewable Nessie session, and allow notifications. The native
   app registers its FCM token for that user's current organisation. Send a
   message or use the normal attention flow while the app is in the background;
   confirm the notification arrives and opens the exact destination. Repeat
   with users in two organisations to verify tenant targeting. The admin
   **Validate** button checks credential exchange only; it does not send an
   Android test notification.

This uses Nessie's direct FCM sender, not the Expo Push Service. A new Android
binary is required for existing installations to acquire Firebase registration.

### Native crash reporting prerequisite

The iOS and Android shells include React Native Firebase Crashlytics for
native release crashes. In these builds, Sentry covers JavaScript faults only.
Crashlytics owns native crash handling on iOS and Android, and Sentry's native
signal handlers stay disabled so the two reporters never install competing
handlers. The mobile Sentry release combines the application ID, version and
native build number. The environment follows the Expo build mode.

Set `EXPO_PUBLIC_SENTRY_DSN` at bundle time to enable JavaScript reporting.
For EAS builds, set it as a plaintext project environment variable in the
environment selected by the build profile, such as `production` for the
`production` profile or `preview` for the `device` profile. Expo embeds this
public ingestion address in the JavaScript bundle. For the direct Android APK,
the release workflow reads the optional `EXPO_PUBLIC_SENTRY_DSN` Actions
secret. An unset DSN leaves mobile Sentry reporting off.
See [Expo's environment variable guide](https://docs.expo.dev/eas/environment-variables/usage/).

Admin controllers run inside the app, so their faults go to the same mobile project.

Optional mobile Sentry uploads use `SENTRY_ORG` and `SENTRY_PROJECT` to
configure Metro and the Expo plugin. The plugin disables automatic uploads
when `SENTRY_AUTH_TOKEN` is absent. Keep that token in the trusted release
environment and verify the matching JavaScript bundle and source maps in the
Sentry project for the released build. Verify native debug files and mapping
uploads in Firebase Crashlytics.

Sentry report fields are allowlisted. The admin bundle can include an error
class, fault code, build version and same-origin build asset coordinates.
Reports exclude conversation content, secrets and tokens, account names and
email addresses, raw exception messages, and absolute local paths.
Crashlytics separately collects crash traces and device and installation
metadata. Its collection and retention are described in
[Firebase's privacy and security reference](https://firebase.google.com/support/privacy/).
See [fault reporting](../deployment/configuration.md#fault-reporting) for
Sentry's noise controls and
[private source maps and native symbols](../standards/build-and-release.md#private-source-maps-and-native-symbols)
for release uploads.

- Register the iOS app as `com.unlikeotherai.nessie` in the same Firebase project as the
  Android app. Keep its `GoogleService-Info.plist` at
  `mobile/GoogleService-Info.plist` for local builds; it is ignored by Git.
- Create an EAS **file** environment variable named
  `NESSIE_IOS_GOOGLE_SERVICES_PLIST` in the Nessie EAS project's `production`
  and `preview` environments, containing that plist. The `production` and
  `device` build profiles select those environments explicitly in `eas.json`.
  `mobile/app.config.js` uses the EAS file path remotely and the ignored local
  file otherwise. The Android build uses its existing ignored
  `google-services.json` file.
- React Native Firebase 26 defaults to Swift Package Manager, which cannot
  share Firebase libraries across Expo's static iOS pod frameworks. The
  `with-firebase-cocoapods` Expo plugin selects CocoaPods before native pod
  installation and raises older dependency pod targets to the app's iOS 17.0
  minimum for Xcode 27; keep it when updating Firebase packages or Expo SDK.
- Build a release, cause one test crash on a disposable installation, relaunch
  it, and confirm that the matching app and version appear in Firebase
  Crashlytics. A dev client may suppress native crash reporting. Confirm the
  iOS dSYM and Android mapping files are uploaded so reports are readable.
- Exercise an enabled, synthetic JavaScript fault separately. Confirm that
  Sentry receives the matching release and only the expected diagnostic fields.

Google Analytics is optional for Crashlytics. If it is enabled for automatic
breadcrumbs, set its reporting location to Czech Republic; that setting does
not select a storage region for Firebase crash data.

Build the standalone `device` profile for a physical phone or tablet:

```sh
cd mobile
pnpm build:device:ios
```

The build opens Nessie directly at `https://app.nessie.works` and can register
an APNs token; it does not need Metro. The `development` profile remains
available only for deliberate debugging work with a running Metro server.

For Android use the local build described below. It requires an owner-held
keystore and never calls Expo Cloud:

```sh
cd mobile
pnpm build:device:android
```

The iOS `preview` profile extends `device`; Android distribution uses Gradle.

### Configure and prove the in-house sender

1. Sign in to Nessie on that physical iPhone or iPad and grant notification
   permission. This registers the native APNs token for the signed-in user and
   current organization. Every signed session has a globally ordered,
   server-issued registration generation, so out-of-order former-session
   requests — including those from a former account — cannot reclaim it. Logout
   retains a non-deliverable tombstone with a newer generation for the same
   reason. A simulator cannot prove APNs delivery.
2. Sign in as a platform super-admin, open **Admin › Advanced › Mobile push setup**, and
   upload the `.p8` key with its Key ID, Team ID, topic
   `com.unlikeotherai.nessie`, and either environment. The secret is encrypted
   in Nessie's server-side secret store and is never returned to a client.
3. Select **Send test to this iPhone**. Nessie looks up only the operator's
   newest iOS token in the current organization, selects that token's APNs host
   (`sandbox` or `production`), and sends a real alert directly to APNs. An
   “APNs accepted” response is provider acceptance, not a claim that iOS
   displayed the banner.
4. Send a channel message. The worker sends the sender as the notification
   title and the destination as a `# channel` context (an APNs subtitle, composed
   into the Android/browser title); a direct mention keeps its explicit
   “mentioned you in # channel” subtitle. This is followed by a whitespace-normalized,
   truncated message preview (at most 140 characters for ordinary queued posts).
   It coalesces bursts by
   the main channel feed or the individual reply conversation and carries that
   exact `/channels/:channelId/threads/:threadId/replies/:rootMessageId` link.
   Muted channels and quiet-hours remain suppressed. Tokens from another
   organization are never selected. For a live agent turn, leave the
   conversation (the channel feed and any reply thread in it both count as
   watching) before its terminal reply: the requester receives one completion
   notification per run. A reply based on restricted sources is rechecked
   against live membership and disclosure grants immediately before delivery.
   The addressed person sees a preview of the current message by default.
   For agent replies over 20 words, the model can supply a one-line summary
   in the same response, limited to 140 Unicode characters. Shorter replies
   and replies without a summary use up to 300 characters of the message.
   A revoked recipient receives no push.
   **Settings › Notifications › Show message text** turns previews off across
   devices while retaining the sender and destination, so an agent reply then
   says “An agent reply is ready.” A DeepWater notice keeps its own generic
   wording (“Your DeepWater research has finished.”) and mention framing.
   The iOS system's Show Previews setting controls whether the delivered text
   appears while the device is locked. Every native and
   browser push also carries that recipient's current total badge: unread
   channel messages plus visible assigned-work and knowledge attention. This is
   an absolute total, never a per-notification increment, so a later
   task/knowledge push cannot overwrite channel unread badges.

For a production check, repeat step 3 with a TestFlight build. It must reach
the production APNs host; a sandbox development token must not be sent there.

### Per-user delivery controls and open-page suppression

Each person controls their own delivery at **Your settings › Notifications**. All
important categories start enabled: channel messages, direct mentions, and
operational budget warnings/blocks for organisation owners. The account-level switch and quiet hours
remain a higher-priority stop for every category; a muted channel continues to
suppress its channel and mention pushes.

Every visible Nessie browser tab and every phone app in front sends a short-lived,
strictly ordered structured foreground surface heartbeat. Its channel target
contains the channel, its container thread, and either a null main-feed target
or the reply conversation's root message, and is accepted only for an active
organization member with channel access. Browser heartbeats additionally require
the window to have focus. Under the same per-user lock used for session
revocation, the API also verifies the heartbeat's exact refresh session is
still live. Before delivering, the in-house worker checks whether any of that
user's active sessions is already displaying the exact channel feed, reply
conversation, operational-usage page, or Automations' Schedules and triggers
list the notification would open. If so, it does not send an
APNs/FCM/browser push—the realtime stream is already updating that destination.
One widening: an agent's answer to the recipient's own live turn usually lands in
a reply thread under their message, and the main feed shows that reply arriving,
so a session on that conversation's feed suppresses it too (a different reply
thread, a different conversation and another person's message do not).
A foreground **desktop or browser** client elsewhere in Nessie is not
suppressed: it receives its in-app banner and registered devices receive the
native delivery. The phone apps show no in-app message banner of their own; the
system push is the notification. A later
background signal wins over a delayed earlier foreground request, and `pagehide`
sends an unconditional null target. Backgrounded, unfocused, stale, revoked,
deactivated, and unrelated pages never suppress delivery; the API reaps expired
session records every five minutes. The selected-surface signal is shared with
the in-app banner: viewing Files, Info, or Runs in the same channel clears both
server delivery suppression and local-banner suppression.

Read state has the same precision as suppression. Each top-level post is the
root of its own reply conversation; opening reply A advances only A's cursor,
not reply B's. Opening the channel feed acknowledges its visible roots without
acknowledging their replies. Existing thread-wide read cursors remain a safe
baseline during the rollout, so deployment never reintroduces historical
unread items.

## iOS TestFlight

Follow the canonical [Apple TestFlight publishing guide](../publishing-apple-testflight.md)
for EAS setup, the local Xcode alternative, versioning, signing checks, and
internal TestFlight distribution.

## Android

Download the current signed APK from the
[latest release](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/releases/latest/download/Nessie-Android.apk).
The public homepage and admin sign-in link directly to this asset. The app is
not on Google Play yet.

The package ID is `com.unlikeotherai.nessie`. A release build requires the
owner-held app signing keystore. Set `NESSIE_ANDROID_KEYSTORE_PATH`,
`NESSIE_ANDROID_KEYSTORE_PASSWORD`, `NESSIE_ANDROID_KEY_ALIAS`, and
`NESSIE_ANDROID_KEY_PASSWORD` in the build process environment. Set
`EXPO_PUBLIC_ADMIN_URL=https://app.nessie.works` and
`EXPO_PUBLIC_RELEASE_CHANNEL=direct` for GitHub downloads. The passwords and
keystore stay outside the repository. Place the matching Firebase client file
at `mobile/google-services.json` before building. No Expo login or paid cloud
build is involved.

For a standalone installed APK from the repository root:

```sh
pnpm --dir mobile build:device:android
adb install -r mobile/android/app/build/outputs/apk/release/app-release.apk
adb shell monkey -p com.unlikeotherai.nessie 1
```

The script regenerates `mobile/android` with Expo prebuild and runs
`assembleRelease` locally. GitHub Actions follows the same path, verifies the
app signing certificate, tests the APK on an emulator, and publishes it as
`Nessie-Android.apk` in a tagged GitHub Release. A future Play `.aab` can be
built with `pnpm --dir mobile build:play:android` using the separate Play upload
key and `EXPO_PUBLIC_RELEASE_CHANNEL=store`. Before the first Play upload,
transfer the app signing key to Play App Signing and confirm Play's certificate
matches the direct APK; the Play app currently has no release.

## Connection recovery

When the server cannot be reached at launch, the app shows **Can't reach Nessie** with **Retry**
(`SignedOutScreen.tsx`). It needs nothing downloaded and works before sign-in. The session store tries again by itself
with growing pauses, and at once when the app comes to the front. A failed attempt never signs anybody out. Once a person
is in, each screen reports its own failed read and offers a retry. The app never queues or repeats a message or another
write for recovery.

## Packages the app bundles

The iOS EAS post-install hook and the local Android build run
`pnpm --filter @nessie/mobile build:packages` before Metro bundles the app. It builds
`@nessie/schemas`, `@unlikeotherai/billing-statement-protocol` and their workspace
dependencies, which the app imports as compiled output. Run it yourself, at the exact
source revision, before a manual Xcode build and before a development server.
Compiling schemas alone omits executor-protocol exports.

### Conversations on iPhone

New messages appear while a conversation is open. Opening a reply thread marks its visible replies as read as they
arrive. Tap **+** beside the message field to attach files, mention someone, set a goal or start research.

When you reopen a conversation or reply thread on the same iPhone, the composer restores your text and uploaded files. Drafts stay on that device and are scoped to the server, account, organisation and team. Drafts containing a detected credential are excluded from disk storage.

Xcode asks for approval of the A2UI schema generator on first build. Review the generator at the revision in `mobile/modules/nessie-chat/a2ui-package.json` and trust that plug-in. The EAS iOS worker installs the same revision-specific approval. A package update requires reviewing the generator again.

Choose a tab above the transcript to see its files, automations or agents. Agent conversations can also show to-dos and triggers. Use **More actions** for People and Channel information when the room offers them. Choosing **Messages** returns to the transcript and its draft.

For an iPhone build that runs without Metro, use the Release configuration with the deployment's HTTPS addresses and the
[identity-checked device installer](../testing/ios-device-updates.md). If the phone has the legacy app, it asks which bundle identity the owner wants to install.
