# Mobile app — push, TestFlight, Android

> [Running the Native Apps](overview.md). No web page and no web engine of its own (`pnpm lint:no-web-engine`), except Kelpie (`mobile/modules/nessie-kelpie`, agent browser only). Two libraries still link the system's: `expo-constants` has a user-agent helper nothing calls, and React Native reads Android's `CookieManager` for its sockets and requests. Neither shows a page.

## Architecture & runtime invariants

- **Core (`mobile/src/core`, TS/Hermes):** session, per-tab history, sections, theme, language, badges, push, links ([native-stack.md](../navigation/native-stack.md)).
- **UI:** SwiftUI/Compose (`mobile/modules/nessie-chat`); Admin and Settings pages are native too (`AdminPage`), with no web page or JavaScript Admin host. External pages open system browser. Pre-core WebView contract: [native-shell.md](../navigation/native-shell.md).
- **Launch:** native icon on `#07152C` → cached Channels menu/theme/tab order (no creds/bodies; iOS `ChannelsHomeCache.swift`) while restoring session; sign-out clears.
- **Origin (`ADMIN_URL`, `mobile/src/app-variant.ts`):** `dev` → `DEV_ADMIN_ORIGIN` (`mobile/src/lib/variant-identity.ts`, Mac LAN IP, Vite proxies `/api`); `prod` → `https://app.nessie.works` (or family). Overrides: `EXPO_PUBLIC_ADMIN_URL`, `EXPO_PUBLIC_CHAT_API_ORIGIN`.
- **Tabs:** iPhone 4 + More; Android ≤5 (`NessieTabBar`, More at slot 5); iPad sidebar; unfolded iPhone Duo side rail.
- **Downloads:** the system's own save and share sheets.
- **External links:** Meet, Teams, `EXPO_PUBLIC_JITSI_DOMAIN` (default `meet.jit.si`; match `NESSIE_JITSI_DOMAIN`) → OS; other sites → system/in-app browser.
- **Auth/consent:** `nessie://auth/callback` / `nessie-family://auth/callback` (cancel restores buttons). Refresh cred in Keychain / Keystore (`mobile/modules/nessie-session`). Team switch replaces session server-side (browser only for new account/re-proof). Consent return triggers re-read (not proof).
- **One-off login code:** code or `{url,token}` JSON (30-min TTL, single-use, invalidated by Renew; [debug-login.md](../standards/debug-login.md)).
- **Motion:** no accelerometer subscription (no iOS Motion & Fitness prompt).
- **No Expo Go** (custom native modules need `npx expo prebuild`). Dev client (Metro required):

```sh
pnpm dev                                # API :5454, admin :5455 (LAN-reachable)
cd mobile && npx expo run:ios --device  # Xcode 26 hang fallback below:
cd mobile/ios && xcodebuild -workspace Nessie.xcworkspace -scheme Nessie -configuration Debug \
  -destination "id=<DEVICE-UDID>" -allowProvisioningUpdates build
node ../../scripts/install-ios-device.mjs --device <DEVICE-UDID> --app <path/to/Nessie.app>
```

### Direct device deployment requests

- Physical device = **build, install, launch** (artifact upload/link alone is incomplete).
- **iOS:** `device` EAS profile (not `development`/launcher) + `node scripts/install-ios-device.mjs --device <DEVICE-UDID> --app <path/to/Nessie.app>`. Checks identity, Apple team, inventory pre-`devicectl`; refuses ambiguous update if legacy `com.km.nessie` present ([ios-device-updates.md](../testing/ios-device-updates.md)).
- **Android:** local signed release APK (unless Metro requested); launch `com.unlikeotherai.nessie`. Confirm connected/provisioned pre-build.
- **Done:** (1) exact hardware UDID + model matched/provisioned; (2) terminated, foreground-launched, stays running; (3) screenshot shows target Nessie screen.

### Existing Android toolchain on dictator

```sh
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
export ANDROID_HOME="$HOME/Library/Android/sdk"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"
java -version; adb version; emulator -list-avds
```

Reuse existing SDK (Ubuntu: `/home/umac/Android/Sdk`). Report build host. Signing: [build-and-release.md](../standards/build-and-release.md#android-signing).

### Simulators & emulators (headless verification)

```sh
cd mobile
npx expo run:ios --port 8082            # avoids faces-metro on 8081
adb reverse tcp:8082 tcp:8082 && npx expo run:android --port 8082
```

- Restart Metro `--reset-cache` after RN edits. Outputs: `/tmp/gpteen-xcode2/Prod/Debug-iphonesimulator/Nessie.app`, `mobile/android/app/build/outputs/apk/debug/app-debug.apk`.
- Local email/password signup works on empty install (re-login web only). ATS allows dev LAN `http://` via `NSAllowsLocalNetworking` (`mobile/app.json`).

### Mobile navigation

- Per-tab history; re-tap → root; native push/pop/edge-swipe & Android Back; deep links seed parents ([native-stack.md](../navigation/native-stack.md)).
- **Orientation:** physical short edge `<600` logical pt = portrait-locked (incl. Max/fold cover); `≥600` pt rotates (tablet/unfolded inner; re-locks on fold; iPad = system policy). Inner landscape shows 2 cols in Clients (Mail/Calendar).
- **Entry:** Projects list → PM **Board**; Channels list → overview. Knowledge pushes child route. Details: `/channels/:channelId/info` (`?section=`), `/members`, `/members/add`.

## iPhone Dev Build And Direct APNs Push

- Direct worker/API → APNs (no Expo Push). Post sign-in registers raw token per account/team (`mobile/src/core/services/push.ts`). Cold tap holds link until session ready (`mobile/src/core/links/router.ts`, waits while typing). Routing payload sits in top-level `body` (`userInfo.body` → `NotificationContent.data`).

### Simulator deep-link replay

```sh
xcrun simctl push <simulator-udid> com.unlikeotherai.nessie mobile/test/fixtures/cold-deeplink.apns
```

Swap IDs to accessible records; verify cold (terminated + banner) and warm (other screen).
- **Portal (`com.unlikeotherai.nessie`):** enable Push Notifications; create `.p8` Auth Key + Key ID (download once, store in secret manager; sandbox + prod); record Team ID; topic `com.unlikeotherai.nessie`.
- **Config:** `expo-notifications`; post `npx expo prebuild --platform ios --no-install`, verify `aps-environment` in `ios/Nessie/Nessie.entitlements`. `mobile/app.json` pins `ios.appleTeamId`. Env stored per token (`sandbox` vs `production`). Optional EAS: `extra.eas.projectId` (`eas init`), `owner`.

### Android FCM prerequisite

- GCP/Firebase project `nessie-509313` (`com.unlikeotherai.nessie`; FCM/Crashlytics no-cost on Spark & Blaze). Recipients selected by org + user.
  1. `google-services.json` → `mobile/google-services.json` (gitignored; `android.googleServicesFile`; release script fails if missing/wrong pkg).
  2. Enable FCM HTTP v1 API; SA role **Firebase Cloud Messaging API Admin**; upload JSON at **Admin › Advanced › Mobile push setup** (encrypted; match `project_info.project_id`).
  3. GitHub `direct-download-release` env: `NESSIE_ANDROID_GOOGLE_SERVICES_JSON_BASE64`.
  4. Verify on Play-services device + 2nd org (**Validate** tests OAuth only, sends no push). Existing installs need new binary.

### Native crash reporting prerequisite

- **Ownership:** Crashlytics = native crashes (iOS/Android); Sentry = JS faults only (Sentry native handlers disabled). Release = `appId + version + buildNumber`; env = Expo build mode.
- **Config:**
  - `EXPO_PUBLIC_SENTRY_DSN` (bundle-time; EAS plaintext env: `production`→`production`, `preview`→`device`; direct APK uses Actions secret; unset = off; [Expo env vars](https://docs.expo.dev/eas/environment-variables/usage/)). Every screen shares one project.
  - `SENTRY_ORG`/`SENTRY_PROJECT` (Metro/plugin); uploads off without `SENTRY_AUTH_TOKEN`. Verify JS maps in Sentry, dSYM/mapping in Crashlytics.
  - iOS plist: `com.unlikeotherai.nessie` in `nessie-509313`; local `mobile/GoogleService-Info.plist` (gitignored); EAS **file** var `NESSIE_IOS_GOOGLE_SERVICES_PLIST` (`production`/`preview`; `mobile/app.config.js`).
  - Keep `with-firebase-cocoapods` (RN Firebase 26 defaults to SPM, incompatible w/ static Expo pods; raises pod targets to iOS 17.0 for Xcode 27).
- **Privacy:** Sentry allowlists class, fault code, build version, same-origin asset coords (no content/secrets/tokens/names/emails/raw msgs/abs paths). Crashlytics: [Firebase privacy](https://firebase.google.com/support/privacy/). Refs: [configuration.md](../deployment/configuration.md#fault-reporting), [build-and-release.md](../standards/build-and-release.md#private-source-maps-and-native-symbols). Optional GA breadcrumbs: Czech Republic reporting location.
- **Verify:** disposable release test crash + relaunch (Crashlytics + symbols); synthetic JS fault (Sentry release + allowlist).

```sh
cd mobile && pnpm build:device:ios      # standalone (https://app.nessie.works, no Metro; preview extends device)
cd mobile && pnpm build:device:android  # local Gradle + keystore (no Expo Cloud)
```

### Configure and prove the in-house sender

1. Sign in on physical iOS & allow notifications. Server registration generation prevents stale reclaim; logout stores newer non-deliverable tombstone. Simulator cannot prove APNs.
2. Super-admin uploads `.p8`, Key ID, Team ID, topic `com.unlikeotherai.nessie`, env at **Admin › Advanced › Mobile push setup**.
3. **Send test to this iPhone** (newest org iOS token; matching `sandbox`/`production` host; accept ≠ display). Prove `production` via TestFlight.
4. **Delivery rules:**
   - Title = sender; context = `# channel` (APNs subtitle / Android+web title; mention: `mentioned you in # channel`); preview ≤140 chars normalized.
   - Coalesced by feed or reply thread; link `/channels/:channelId/threads/:threadId/replies/:rootMessageId`. Suppresses muted/quiet-hours/other-org/revoked.
   - Agent completion: 1 push/run if requester left (feed + any reply count as watching); restricted replies recheck membership/disclosure pre-send; >20-word reply optional 1-line summary (≤140 chars), else ≤300 chars.
   - **Settings › Notifications › Show message text** off → `An agent reply is ready.` DeepWater → `Your DeepWater research has finished.`
   - Carries **absolute total badge** (unread channels + assigned work + knowledge attention).

### Per-user delivery controls and open-page suppression

- **Your settings › Notifications:** channels, mentions, org-owner budget warnings/blocks default on (account switch, quiet hours, mute override).
- **Foreground heartbeat:** visible phones & focused browser tabs send ordered target (channel + thread + null/reply root; API checks org/channel membership + live refresh session under revocation lock).
- Suppresses push if any active session views exact feed, reply thread, operational-usage, or Automations Schedules & triggers (live agent reply also suppressed by its main feed). Elsewhere in desktop/browser: NOT suppressed (banner + native push); phones have no in-app banner.
- Later background beats delayed foreground; `pagehide` sends null; stale/unfocused/revoked/unrelated never suppress (5-min reap). Files/Info/Runs clear server & local suppression.
- **Read cursors:** opening reply A advances A only; main feed acks visible roots only. Legacy thread cursors remain safe baseline.

## iOS TestFlight

See [publishing-apple-testflight.md](../publishing-apple-testflight.md).

## Android

- Package `com.unlikeotherai.nessie` (Play: internal testing only; repo link: `https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/releases/latest/download/Nessie-Android.apk`).
- **Env (keystore outside repo; place `mobile/google-services.json`):** `NESSIE_ANDROID_KEYSTORE_PATH`, `NESSIE_ANDROID_KEYSTORE_PASSWORD`, `NESSIE_ANDROID_KEY_ALIAS`, `NESSIE_ANDROID_KEY_PASSWORD`, `EXPO_PUBLIC_ADMIN_URL=https://app.nessie.works`, `EXPO_PUBLIC_RELEASE_CHANNEL=direct` (Play: `store`).

```sh
pnpm --dir mobile build:device:android
adb install -r mobile/android/app/build/outputs/apk/release/app-release.apk
adb shell monkey -p com.unlikeotherai.nessie 1
```

- Prebuild + `assembleRelease` (CI verifies cert, emulator-tests, publishes `Nessie-Android.apk` on tagged GitHub Release). Play bundle: below.

### Google Play

Raise `expo.android.versionCode` in `mobile/app.json` and commit it. Then:

1. Build the bundle on the fleet: `bella submit mobile-android-play-bundle --env NESSIE_GOOGLE_SERVICES_BASE64=… --env EXPO_PUBLIC_SENTRY_DSN=…`. It is signed with a key made for that one build. On a machine that holds the upload key, `pnpm --dir mobile build:play:android` builds it signed.
2. `node mobile/scripts/release-play.mjs <bundle.aab>` signs it with the upload key and puts it on internal testing. It needs the four `NESSIE_ANDROID_*` variables of the **upload** key (not the direct APK's key, which stays the app signing key in Play) and `NESSIE_PLAY_SERVICE_ACCOUNT`. Signed on another machine that keeps the key, the bundle is sent as it is: then leave the four variables out. Take the build's own signature (`META-INF/THROWAWA.*` and `MANIFEST.MF`) out before you sign there: Play refuses a bundle with two.

Nobody signs in to Play Console. The service account may release Nessie to testing tracks only, and has no key: `gcloud` makes it a token of 15 minutes, for a person with the Service Account Token Creator role on it. The testers get the release at once. `release-play.mjs <bundle.aab> internal draft` leaves it for somebody to roll out in Play Console.

## Connection recovery

- Launch offline → **Can't reach Nessie** + **Retry** (`SignedOutScreen.tsx`). Backoff retry + foreground trigger; never signs out. Post-login screens offer per-read retry; writes never queued/replayed.

## Packages the app bundles

- EAS post-install & local Android run `pnpm --filter @nessie/mobile build:packages` (`@nessie/schemas`, `@unlikeotherai/billing-statement-protocol`, deps). Run manually before Xcode build or dev server (`schemas` alone omits executor-protocol exports).

### Conversations on iPhone

- Live msgs; open reply thread marks visible replies read. **+** attaches, mentions, sets goal, starts research.
- Local drafts scoped to `(server, account, org, team)` (text + uploaded refs; secret-flagged drafts excluded from disk).
- **A2UI generator:** first-build Xcode approval (`mobile/modules/nessie-chat/a2ui-package.json`; EAS matches revision; re-review on update).
- Room tabs: files, automations, agents (+ to-dos/triggers in agent rooms); **More actions** → People / Channel info; **Messages** restores transcript + draft.
- Standalone Release: HTTPS origins + [ios-device-updates.md](../testing/ios-device-updates.md).
