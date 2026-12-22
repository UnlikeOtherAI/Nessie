# Mobile app — WebView shell, push, TestFlight, Android

Chapter of [Running the Native Apps](overview.md).

The Nessie mobile app uses a single native launch screen with the centred app
icon on the dark brand ground (`#07152C`) and no secondary graphic splash. On
iPhone and iPad builds with the native Channels home, the last rendered Channels
menu, theme, and tab order are cached on device (`ChannelsHomeCache.swift`,
display data only — no credentials or message bodies) so the launch screen fades
straight out into the cached native menu while the underlying WebView stays
unmounted until the fade completes (or the person taps a control), then mounts
silently in the background and refreshes live data in place. Signing out clears
the cached menu immediately. Without a cached native menu, the WebView mounts
immediately and the launch screen fades out when the hosted interface reports
ready or the connection recovery screen takes over.

Current iOS and Android tablet builds use the shared in-app sidebar and retain
the native toolbar, with no native tab strip or floating dock. Phones retain their existing tabs.
Android uses the physical display short edge (600 dp) to identify a tablet,
including unfolded inner displays; narrowing a window or opening the keyboard
does not change that identity. New builds advertise `navigation: sidebar`; older
installed builds retain their native chrome until updated.

The mobile app keeps one persistent WebView around the admin. Phones draw
native navigation tabs: Channels, Clients, Projects, Docs, Admin and Search.
iPhone presents the first four and More, whose shared web popover opens Admin
or Search. Android keeps its floating dock, with full accessibility names on
narrow phones and localized labels when all six fit. Tabs remain hidden at
login/bootstrap and on full-screen composition.

Tablets use the existing SidebarRail for destinations and creation. Their native
toolbar retains search, history, alerts, team, Focus and the top-right user menu.
The rail hides its duplicate identity controls, including the bottom-left user
avatar. A `tabletToolbar` capability keeps older sidebar builds usable until
updated. The native frame reserves the toolbar and top safe area. Older installed iPad
builds retain their native top toolbar until updated.

Selecting an existing workspace stays inside the persistent WebView: the shared
menu calls Nessie's server-authorized UOA workspace-switch route and atomically
replaces the session. It does not open `ASWebAuthenticationSession`. Only
**Add a workspace** (and an exceptional target whose renewable proof is missing)
opens hosted UOA. For the exceptional switch, only the proof step leaves the
WebView: every terminal browser result is retained in a bounded native queue
until the web callback handler is ready, then the exact target is recovered and
the original in-app route is restored. Cancellation or failure keeps the
current session and workspace; it never sends the person through logout.
The duplicate web header trigger is omitted on phone shells and older iPad shells.
Tapping **Search** opens the full `/search` page
on iPhone and Android; on iPad it opens the native search overlay. The URL split
lives in `mobile/src/config.ts`:

- **dev** → `http://<YOUR-MAC-LAN-IP>:5455` (the admin Vite dev server; edits
  hot-reload on the device, and the admin's `/api` calls are proxied to the API)
- **prod** → `https://app.nessie.works` (the hosted admin)

Update the dev branch of `ADMIN_URL` to your Mac's LAN IP before building. The
old native app (login/channels screens) is archived at `archive/mobile-native`.

**Attachment downloads.** The hosted viewer's download action uses the native
file-export capability described in the [shell contract](../navigation/native-shell.md#file-export).
Android saves through the system folder picker; iOS offers the system share
sheet and Save to Files. This requires rebuilding the app with SDK 55
`expo-file-system` and `expo-sharing`. Older installed versions show an update
or browser instruction when Download is pressed; the shared file viewer remains
available through the hosted admin without an app update. Native transfers are
capped at 64 MiB; larger files can be downloaded in a regular browser.

**External call links.** The mobile shell keeps its WebView on the configured
admin origin. Top-level links to Google Meet and Microsoft Teams open in the
system browser, as do Jitsi links for the shell's own
`EXPO_PUBLIC_JITSI_DOMAIN` configuration (default: `meet.jit.si`). Set that
build-time variable to the same hostname and optional port as
`NESSIE_JITSI_DOMAIN` for a self-hosted Jitsi deployment; it is deliberately
not accepted from the hosted admin page. Other non-Nessie top-level origins are
blocked rather than treated as generic external links, while embedded content
continues to load normally.

**Connector sign-in.** Connecting an OAuth app from the iPhone or iPad WebView
does not use the native SSO `ASWebAuthenticationSession`: a connector provider
returns to Nessie's HTTPS callback, not an app deep link. The hosted admin sends
only the pending connector's authorization URL through the typed
`nessie:connector-authorization` bridge. Before calling `Linking.openURL`, the
native shell accepts only an absolute HTTPS URL with a host and no embedded
credentials; this dynamic authorization capability is separate from the fixed
allowlist for call links. The WebView remains on the configured Nessie admin
origin while the operating system browser shows the provider. On app foreground,
the shell explicitly notifies the pending Connect flow to re-fetch the app
status, so the dialog renders **Connected** once Nessie's callback has finished.
Browser web keeps its normal centred `window.open` connector popup.

Personal → Google uses that same authorization bridge for first connection,
all or selected permissions, individual grants, and reauthorization. The hosted
admin refreshes the account and permission reads on native foreground, browser
focus, or visibility return after consent was opened. Returning is only a reason
to re-read the server, never evidence that Google granted a requested scope.

**Navigation bridge.** Neither tab surface hosts separate WebViews — each drives
the single WebView via the postMessage bridge. Tapping a tab calls
`window.__nessieNavigate(path)` in the SPA; the SPA reports route changes back as
`{ type: 'nessie:route', path }` so the selected tab resyncs. On the web side
this lives in `admin/src/providers/NativeShellBridge.tsx`, gated on
`isReactNativeWebView()` (`admin/src/lib/mobile-shell.ts`). In the native shell
the admin hides its own left rail and bottom tab bar. Phone-sized native layouts
also hide the admin top bar entirely; the iPad native layout hides that web top
bar too and receives the reserved shell descriptor through the same
`nessie:screen-bar` message as phones. Its item handlers live in the web;
Search opens the existing native Search tab overlay. Because that web top bar is
absent on iPhone, the native `App.tsx` frame reserves the status-bar inset for
every phone route — including tab roots whose content is not a direct admin
column — while `mobile/src/lib/webview-inject.ts` leaves full-screen web
surfaces clear of the home indicator. Status-bar indicators follow the actual
native backdrop (rather than WKWebView's optional colour-scheme value): the
phone header when present and the iPad's native root frame otherwise. Light
surfaces therefore use dark icons. The iPhone tab controller uses its
transparent scroll-edge appearance, and is constrained to the tab-bar overlay,
so it stays above the WebView without intercepting the page. This lets the
glass blur the content actually scrolling beneath it without a second tinted
bar behind the controls. Every phone route has a page-shell end spacer equal to
the tab-bar height plus the home-indicator inset; nested vertical scrollers
receive the same internal inset. This covers full-height and horizontal layouts
as well as ordinary lists. It never shortens the page or sidebar surface:
content continues behind the glass while the final row can scroll above it. iPad and Android
reserve their top inset in the native frame. Android's
floating dock blurs the live page on Android 12 and newer, with a translucent
theme tint and highlighted pill edge; older devices retain a stronger tint
for readability. This uses `expo-blur` and requires rebuilding the native app.
It has no independent separator: the shared dock-geometry contract
adds its exact interaction clearance to the WebView columns, keeping the chat
composer entirely above the dock while page backgrounds continue beneath it. The
per-section secondary sidebar (channel list, admin sub-pages, …) opens from a
**top-left hamburger** as a slide-in drawer. Mobile *web* (a phone browser, no
native shell) gets an equivalent web-rendered bottom tab bar instead — and, like
the native phone layout, hides the admin top bar entirely whenever that bottom
tab bar is shown (`hideTopBar` in `AdminShellLayout.tsx`). Global search is
reached from the bottom bar's **Search** tab, and each page renders its own
mobile header (hamburger + title) for drawer access. Phone roots declare team, Recents, Alerts and account through `ScreenHeader`.
Focus is shown only on the Channels menu page, including the phone browser.
Detail screens carry their own title, subtitle, Back and actions.

On native iPhone and Android `single` layouts, `NativeScreenBar` draws those
descriptors above the WebView and the web header is hidden. The band stays
64 points high past the auth gate, including compose, so navigating never
changes the content frame. A layer without a descriptor is a bare band. The
team leading replaces the visible title lane at roots. Its full name and
account button appear only on the Channels menu page; other roots show the
team icon and chevron on every platform. Account and Focus are pinned when
declared. The width budget keeps More for overflow, and menu
entries keep their disabled, checked and detail state. Both platforms open the existing React menu beneath the native bar, aligned
right on tablets and phones. The iPhone More tab also opens a web popover.
Android hardware Back closes an open web menu before navigating, even on a
root or tablet. Native taps name the
layer and item and invoke the web's live handler, so transitions cannot run
another screen's action.

On tablet-sized `split` windows, including Android and unfolded large phones,
the web keeps each column header and the native band draws the shell descriptor.
The compact landscape height remains 46 points. The header owns the status-bar
backdrop, using the resolved chrome palette and its actual contrast.
Its Slack-positioned
bottom-right **+** is deliberately limited to the Channels root: it uses the
theme's darker primary colour (`--accent-strong`) and expands directly into the
highlighted **Message** action. The surrounding native sheet and its compact
**Project** and **Channel** choices fade and grow around that action. **Project**
replaces Slack's Huddle, **Channel** remains a regular row, and **Message**
opens a direct message. Each delegates to the same web-shell handler and dialog
as the sidebar, rather than creating a second permission path. The Channels,
Projects, Knowledge, and Admin WebView sidebars each carry
the native-touch marker on iPhone, iPad, and Android, so those installed
interfaces use the same Slack-scale 38-point rows and 14px menu type while
desktop remains compact even on a touchscreen. Project folder rows alone are
bold. Human, agent, and workspace avatar tiles use the same subtly rounded
square shape everywhere. Human avatar
presence badges use a three-pixel cutout that matches the sidebar background.

Mobile Safari and Android browsers render the same root descriptor through
`ScreenHeader` and the shared web controls. The browser owns its system and
address-bar chrome. Where the
normal top-bar **Help & feedback** icon is absent, the same **Help & feedback**
route is available from that right-hand account menu.

The native **Admin** sidebar ends with a native-only **Full refresh** action on
iPhone, iPad, and Android. It remounts the embedded WebView at the current
route and adds a cache-busting URL marker, so it can recover stale or failed
hosted content without adding an equivalent control to the browser UI.
Participant-named conversation rows retain the complete participant list in a
custom HTML hover tooltip, whether they appear in Direct messages, Projects,
Channels, or Starred. Their visible label is measured in the sidebar: complete
names are shown first, then surnames collapse to initials, then the first names
that fit followed by an ellipsis and a `+N` count. The tooltip lives outside the
scrolling sidebar and has no pointer events, so a touch still opens the
conversation on its first tap. Project and channel action popovers use a 12px
container radius with a padded, 8px-radius action row so their choices do not
feel cramped.

The login route is its own full-height touch-scroll container because the page
root remains fixed for the authenticated shell. On phone widths it presents the
sign-in panel before the welcome panel, keeping hosted SSO visible without an
initial scroll; desktop keeps the two-column welcome/sign-in order.
On the hosted web app, UOA returns to the byte-exact `/login?code=…` redirect
URI and the callback completes there: the one waiting card (the entry stage)
stands in for the form while the exchange runs, and the destination then
replaces the callback, so neither the interactive login form nor the callback
remains in browser history. Native shells never use that route; their callback
arrives as `nessie://auth/callback`.
Native SSO reports every terminal `ASWebAuthenticationSession` result back to
that login surface. A successful deep link continues through the existing PKCE
exchange; closing or dismissing the iOS sheet clears the pending PKCE attempt
and restores the provider button without showing an error. A native session
failure also restores the button and shows a retryable message. The native
callback remains queued until the SPA acknowledges it; returning the app to the
foreground immediately replays any unacknowledged result. No elapsed-time
fallback decides whether authentication succeeded.

The installed mobile login has the debug button in its lower-right safe area.
Paste the one-off code or `{url,token}` JSON created on a signed-in UOA device.
It creates a fresh renewable session. Codes expire after 30 minutes, work once,
and are invalidated by Renew. See [debug login](../standards/debug-login.md).

**Lifecycle and session persistence.** Moving the native app to the background
and foreground again preserves the existing WebView instead of navigating or
remounting it on a timer. This keeps the current route, DOM storage, and WebKit
cookie store intact so a normal app switch does not restart session bootstrap or
race refresh-token rotation. Recovery remains event-driven: iOS reloads only
after WebKit reports that its content process terminated, Android remounts after
its render process is gone, and the capped boot watchdog retries genuinely
blank or failed page loads. The hosted admin also checks its asset signature
when the page becomes visible and reloads if a newer build was deployed while
the app was away; local storage retains saved values, not the live DOM or React
component state.
When a new WebView document starts, the iPhone shell clears the previous
document's native navigation descriptors and any interrupted header animation.
The page then republishes its current layer, including contextual-list tab
roots, before the native controls return. This prevents a suspended animation
from leaving an empty header after WebKit reloads.

**Feedback without motion access.** The mobile shell does not subscribe to
accelerometer data, so iOS/iPadOS does not ask for the broad “Motion & Fitness
Activity” permission at launch. Feedback remains available through Help and
Feedback on iPad and the admin Feedback section on every form factor.

`react-native-webview` and `react-native-bottom-tabs` are native modules, so
**Expo Go cannot host the app** —
you need a prebuilt build (`npx expo prebuild` regenerates `mobile/ios` /
`mobile/android` with autolinking). An iOS physical-device build requires Apple
Developer signing; Android uses the signing setup below.

For **developer work only**, start the local admin/API and build a development
client. This is deliberately a different path from putting a working Nessie
app on someone's phone: it opens the Expo launcher and needs Metro while it is
being used.

```sh
# 1. Run the admin + API dev servers (repo root); the admin must be LAN-reachable.
pnpm dev                      # API :5454, admin :5455

# 2. Build + install a Metro-dependent development client:
cd mobile
npx expo run:ios --device     # prebuild + pods + build + install + launch + Metro
```

To try the iPhone chat preview, run the API and admin from the same revision as
the development client. Set `EXPO_PUBLIC_NATIVE_CHAT_PREVIEW=1` and
`EXPO_PUBLIC_ADMIN_URL` to that admin's URL before starting Expo. Open Channels,
choose a conversation and tap its reply count. Use the ellipsis beside a
message to reply, edit or react. The account button opens the iOS account
sheet. Conversation links, Back and tab changes use the same navigation
history as the web app. SwiftUI renders the selected screen and URLSession
sends requests to the configured API for the selected team. Menu and chat labels use the app’s supported languages. On the Channels menu, tap a section heading or a project to fold its
rows. Tap the moon to switch Focus mode on or off. The menu and the area
behind the clock change color together. Use a test team for this preview.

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
ready to migrate. Both launch the normal Nessie WebView shell directly. The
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

The WebView shows the admin's own login (SSO + local-dev email/password); there
is no separate native login. ATS allows the dev LAN `http://` origin via
`NSAllowsLocalNetworking` in `mobile/app.json`.

### Mobile navigation

The mobile shell keeps the native system tab bar as the primary section switcher
and leaves page data, URLs, and conversation state in the admin React app.

- On a **phone**, selecting or reselecting Channels, Projects, Knowledge, or
  Admin opens that tab's contextual navigation list first. Selecting an item
  then pushes its detail route in from the right while the list moves left. A
  conversation's Back control, browser/WebView Back, or tab-root navigation
  reverses that motion. This shared admin transition runs in both the iPhone
  and Android WebView shells (and narrow mobile web), and follows the system's
  reduced-motion preference. A forward push mounts its destination fully
  offscreen, gives the browser one painted frame to lay out and composite it,
  and only then starts the paired transforms. Navigation does not wait for
  network data: the destination's own loading state is prepainted instead of
  flashing into existence during its first moving frame.
- **Phone orientation** follows the physical display, not the length of a
  handset or its current window. iPhones and Android phones whose screen's
  shorter edge is under 600 logical points are locked upright in portrait;
  this includes Max-class phones and foldable cover displays. Tablet-sized
  displays and unfolded inner displays with a shorter edge of at least 600
  logical points may rotate. Folding back to the cover display restores the
  portrait lock. iPad keeps its system orientation policy. An eligible iPhone
  inner display in landscape reports the large-phone landscape form factor:
  it retains the phone's section navigation and Search destination. In Clients,
  the native menu stays beside the detail, including Mail and Calendar. Rotate
  back to portrait to continue on the same Clients screen. Other landscape
  sections keep their web workspace and fixed 260px secondary column.
- A phone edge-swipe is owned by that same admin stack. The prior React screen
  remains mounted underneath the current one, so it is visible continuously
  under the finger with its scroll and component state intact. Native WebView
  history swiping is disabled on phone geometry to prevent the whole SPA from
  sliding over an empty host; tablet geometry keeps native history gestures
  because it never mounts the phone stack. Android hardware Back, the circular
  on-screen Back, and a completed edge-swipe all use the same history decision.
- A project selected from the phone **Projects** list opens its PM **Board**
  columns by default. A project selected from the **Channels** list still opens
  the project overview because that entry point supplies conversation context.
  Selecting a Knowledge space or product document view uses an addressable
  child route and pushes the shared Knowledge workspace over its list.
- Every phone route below its contextual list has one leading **Back** control,
  including project overviews opened from Channels. It returns to the route's
  immediate owning list (Channels, Projects, Dashboards, Knowledge, Apps, or
  Admin), so a direct link remains inside Nessie; tab roots retain the
  navigation-menu control instead. Stateful nested surfaces (Knowledge documents/history/editor
  and Admin column-browser details) reuse that one leading slot and unwind one
  local level before the route. Retained off-screen columns are inert and hidden
  from accessibility, so only the on-screen Back doorway is interactive.
- A conversation's Details are addressable at
  `/channels/:channelId/info` (a section in `?section=`), with People at
  `/members` and Add people at `/members/add`. This gives a cold deep link the
  same deterministic Back path as an in-app navigation sequence.
- **iOS** uses the translucent circular conversation Back affordance alongside
  the system Liquid Glass tab bar. **Android** uses the same routes and
  hierarchy, but keeps its normal Material-style Back affordance rather than
  imitating iOS glass.
- **iPad, unfolded iPhones in landscape, Android tablets or unfolded inner
  displays with a multi-column viewport, and desktop** retain
  their side navigation beside the selected detail and never mount the phone
  transition viewport; a conversation's Details is a sheet beside it, not a
  phone-style replacement.

## iPhone Dev Build And Direct APNs Push

Nessie sends iOS notifications **directly from its own worker/API to APNs**. It
does not use Expo Push. The iOS app registers its raw APNs token after an
authenticated WebView route loads; the authenticated admin then stores that
token with the current organization. A notification tap returns to the exact
channel message when its deep-link target is still available. On a cold launch,
the native shell caches that target before creating the WebView and the React
navigation bridge reads it only after the router has mounted. The SPA root
redirect also selects that cached target before its ordinary `/channels`
landing route runs, so the default Personal Assistant conversation cannot
replace the notified conversation. The target remains cached until the SPA
reports that exact route back, then is cleared to prevent reopening an old
message later. Direct APNs routing metadata is carried in the top-level
`body` object: Expo serializes that remote `userInfo.body` as
`NotificationContent.data`, which is the native bridge's actionable payload.

### Simulator deep-link replay

Use the maintained APNs fixture and WebView route harness to prove both a cold
notification tap and a warm tap without waiting for a live agent reply. Start
the harness and Metro with its URL, then use `simctl push` with
`mobile/test/fixtures/cold-deeplink.apns`; the harness renders the exact path it
acknowledges back to the native shell. This exercises the same APNs custom data
shape and native notification-response bridge as production:

```sh
pnpm --filter @nessie/mobile test:deeplink-simulator
EXPO_PUBLIC_ADMIN_URL=http://YOUR_MAC_LAN_IP:5462 pnpm --filter @nessie/mobile start -- --dev-client
xcrun simctl push <simulator-udid> com.unlikeotherai.nessie mobile/test/fixtures/cold-deeplink.apns
```

For the cold case, terminate Nessie before sending and tap the system banner.
For the warm case, leave Nessie running on another path, send the same fixture,
and tap its banner. Both must render the fixture's full reply-thread URL; a
Personal Assistant route or an in-app banner destination is a failure.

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

The hosted admin page runs inside a WebView and uses the hosted admin bundle's
`VITE_SENTRY_DSN`, `VITE_SENTRY_RELEASE` and `VITE_SENTRY_ENVIRONMENT`.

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

Every visible Nessie browser tab or native WebView sends a short-lived,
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
native delivery. The native iPhone/iPad/Android WebView does not render the
duplicate in-app message banner; its system push remains the notification
surface. A later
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

### Screen bars in native shells

`@nessie/screen-bar` supplies the descriptor, icon table and parser to the
admin and mobile workspace directly from TypeScript source. `NativeScreenBar`
draws every iPhone and Android phone layer in a constant band after sign-in.
The native renderer dispatches the originating layer key with every Back,
button and menu-entry tap. On split layouts the native row reads the reserved
`shell` descriptor while the web owns each column header; iPad retains its
native section strip beside that row. More and header dropdowns use the shared React popover beneath the native
bar, aligned right, including menu notes, disabled choices and state. The
iPhone bottom More tab uses a web popover above its native tab bar.
The native width rule and layer-retirement behavior have focused mobile unit
tests. Metro resolves the shared source through its normal workspace support.
The floating creation control stays on the Channels menu whose descriptor
declares the team leading lane; a pushed stage over a root pathname hides it.

`NativeShellFrame` owns the native chrome composition and WebView edge
clearances. `App.tsx` keeps the WebView transport, push/auth queues and bridge
authority. The display lifecycle lives in `useNativeShellDisplay`; the locale
cache/page precedence and direct Android update prompt each have their own
focused hooks. Orientation changes continue to preserve the mounted WebView.

## Connection recovery

If the hosted page fails to load because the device is offline, DNS fails, a
request times out or the main document returns an HTTP error, iOS and Android
show a native, centered **Unable to connect** screen with **Retry**. It works
before sign-in and does not require downloading the admin. Native navigation
controls are hidden while recovery is visible. Copy follows the cached native
language; the screen uses the last received theme, with a readable cold-start
palette. Subresource HTTP errors and cancelled WebKit navigation do not replace
the app.

On iPhone the signed-in tabs do not need the page, so they stay up and usable.
There the screen appears between the header and the tab bar, on a tab the page
draws itself or after a press only the page can carry out
([native stack](../navigation/native-stack.md#without-the-page)).

The app asks for the page again by itself: 2 seconds after a failed load, then
after 4, 8, 16 and every 30 seconds. A page that is only slow keeps loading; it
is asked for again after 60 seconds, then 120, then every 240
(`nativeRetryDelay`). When a slow page then fails, or arrives and stays blank for
9 seconds, the short delays apply. The count starts over once the page has run.

Retry remounts the WebView with a fresh document request at the last acknowledged
route, preserving its query and fragment and replaying pending notification
links through the existing bridge. **Connecting…** stays visible until the admin
acknowledges its route. A hung load releases Retry after 30 seconds. Returning
to the app from network settings also retries a failed document. No messages or
other writes are queued or replayed by recovery; offline reading/editing is
outside this feature. A team chosen in the switcher and a control of the iPhone's
header are not writes: they wait for the page and run once.

The existing stale/blank-document watchdog remains bounded to four automatic
retries. Transport failures stop that loop and immediately expose Retry; after
blank-load retries are exhausted, the same screen appears and the automatic
attempts above take over. A manual retry resets that allowance and remains
available after repeated failures.

The local-only headless `test:e2e:connection-recovery` journey renders the actual
native screen and recovery hook through React Native Web at phone and tablet
sizes. It checks failed load-end ordering, the automatic attempt, repeated retries, exact route
retention, hung loads, a failure after a hang, successful boot, dark/light palettes and German copy.
Create an ignored preview runtime inside this task's worktree (do not change
production dependencies):

```sh
mkdir -p tmp/recovery-web
printf '{"private":true}\n' > tmp/recovery-web/package.json
pnpm --dir tmp/recovery-web add --ignore-scripts react@19.2.4 react-dom@19.2.4 react-native-web@0.21.2 esbuild@0.27.7
NESSIE_RECOVERY_WEB_NODE_MODULES="$PWD/tmp/recovery-web/node_modules" \
  pnpm --filter @nessie/mobile test:e2e:connection-recovery
```

Screenshots are saved outside the worktree under `/tmp/nessie-connection-recovery`
(`NESSIE_RECOVERY_ARTIFACTS` overrides it). Browser proof covers the screen and
JavaScript lifecycle; a new mobile binary is needed for installed apps, and a
physical-device offline/reconnect check remains distinct from this preview.
Set `CHROMIUM_PATH` if Chromium is installed outside Playwright's browser cache.

The iOS EAS post-install hook and local Android build use Turbo to build
`@nessie/schemas` and its workspace dependencies before Metro bundles the app.
A manual Xcode candidate also needs that generated workspace output from its
exact source revision; compiling schemas alone omits executor-protocol exports.

### Shared menu and chat preview on iPhone

The development build enables the [interface catalogue](../../interface/README.md) with `EXPO_PUBLIC_NATIVE_CHAT_PREVIEW=1`. Use iOS 17 or later. On an iPhone every screen, web pages included, is pushed on one system navigation stack with one bar; Back and the edge swipe are the system's ([the native stack](../navigation/native-stack.md)). On an iPad the sections and a section's list have a column of their own beside that stack. Open Channels, switch sections from the tab bar or More, and select a menu group or conversation. Web-owned message cards open their conversation in the existing admin presenter.
New messages appear while you have a conversation open. Opening a reply thread marks its visible replies as read as they arrive.
Use **More actions → Open in web** on an iPhone chat screen for the full
admin view. The iPhone account menu also offers **Open in web** for language
and status settings. Tap **+** beside the message field to attach files, mention someone, set a goal or start research. The research brief opens in the conversation’s web view.

When you reopen a conversation or reply thread on the same iPhone, the composer restores your text and uploaded files. Drafts stay on that device and are scoped to the server, account, organisation and team. Drafts containing a detected credential are excluded from disk storage.

Xcode asks for approval of the A2UI schema generator on first build. Review the generator at the revision in `mobile/modules/nessie-chat/a2ui-package.json` and trust that plug-in. The EAS iOS worker installs the same revision-specific approval. A package update requires reviewing the generator again.

Choose a tab above the transcript to see its files, automations or agents. Agent conversations can also show to-dos and triggers. Use **More actions** for People and Channel information when the room offers them. Choosing **Messages** returns to the transcript and its draft.

For a direct iPhone preview that runs without Metro, build the admin distribution from the matching revision. Set `NESSIE_DEVICE_ADMIN_DIST` to its absolute distribution directory, `EXPO_PUBLIC_RELEASE_CHANNEL=direct`, and `EXPO_PUBLIC_NATIVE_CHAT_PREVIEW=1` before Expo prebuild. Use the deployment's HTTPS admin and API origins when bundling the Release app. Prebuild verifies every referenced object and embeds the admin in the signed app. The preview uses the normal sign-in flow. Use the [identity-checked device installer](../testing/ios-device-updates.md). If the phone has the legacy app, it asks which bundle identity the owner wants to install.
