# Nessie Family: native iOS and Android apps

The plan for the Nessie Family phone and tablet apps. It follows the
[build contract](build.md): family is only an interface, so the family app is
the existing Nessie mobile app with a different identity, and every native
capability added for it is a capability of both apps. The variant itself
(tranche N1 below) is built on `family/native-1`; everything else is planned
here.

## How the apps are built today

Since December 2026 the family variant holds no web view: see
[Native throughout](#native-throughout-december-2026). What follows describes
the work app, and the family app as it was until then.

`mobile/` is one Expo (SDK 55, React Native 0.83) project that wraps the hosted
admin in one persistent WebView. Native code draws only the chrome around it:
the screen bar from the shared `@nessie/screen-bar` descriptor, the phone tab
bar from the `nessie:navigation-tabs` list the web publishes, the iPad toolbar,
push, sign-in through `ASWebAuthenticationSession` or Custom Tabs, file export,
link sharing, dictation, the phone keyboard and the embedded Kelpie browser.
The `ios/` and `android/` projects are not in Git: `expo prebuild` generates
them from `mobile/app.json`, the dynamic `mobile/app.config.js` and the config
plugins in `mobile/plugins/`. Identity-dependent plugins already derive their
identifiers from the configured bundle identifier and scheme (the dictation
keyboard extension and its app group, for example).

iOS store and device builds use EAS (`mobile/eas.json`, team `23B7GTLBN7`);
Android release APKs are built locally by `mobile/scripts/build-android.mjs`
and signed by Gradle with the owner-held key, never by Expo Cloud. Push goes
directly from Nessie to APNs and FCM (Firebase project `nessie-509313`), not
through Expo. Crash reports use Firebase Crashlytics and Sentry. The admin
address is build-time configuration in `mobile/src/config.ts`: the LAN dev
server in development, `https://app.nessie.works` in release, or
`EXPO_PUBLIC_ADMIN_URL`. The separate Nessie Dictation app is a different
product with its own Expo project (`native/dictation-mobile`); it is not the
precedent here, because it has its own entry point and screens.

## The variant mechanism

**One build-time switch, `NESSIE_APP_VARIANT`, read by `mobile/app.config.js`.**
Unset (or `nessie`) gives today's app with byte-for-byte the same Expo config.
`family` applies the identity in `mobile/variants/family.js` on top of the
same config: name, slug, scheme, bundle identifier, application id, icons,
splash, chrome colours, iOS permission copy and the entry address. The
identity reaches JavaScript through `expo.extra.nessieVariant`, read once by
`mobile/src/app-variant.ts` (parsed by `mobile/src/lib/variant-identity.ts`),
which resolves the entry address; the native shell's pre-paint colours come
from there too. The Nessie config carries no `nessieVariant`, and its absence
means Nessie.

Why this and not the alternatives:

- **Not a fork or a second Expo project.** A second project duplicates
  `App.tsx`, the plugins and every native capability, which is the defect
  Rule zero forbids. The Dictation app is a second project because it is a
  second product.
- **Not native build flavours or Xcode schemes.** The native projects are
  generated; flavours would have to be re-injected by plugins on every
  prebuild and would split the configuration between JSON, Gradle and Xcode.
  An Expo app variant is the supported pattern for "same code, different
  identity" and keeps all of it in one reviewed JavaScript file.
- **Not a runtime switch.** Bundle identifier, icon, splash and URL scheme are
  fixed at build time on both platforms; only a build-time switch can change
  them.

The variant module may only carry identity. Behaviour that differs between the
apps comes from the hosted web (which shell the team uses), never from a
variant check in native code. The one exception allowed is choosing
identity-shaped content for a shared capability, such as which actions the
native welcome screen offers.

Both variants generate into the same ignored `mobile/ios` and
`mobile/android`; switching variant regenerates them with `--clean` (the
Xcode project is named after the app: `Nessie` or `NessieFamily`). A checkout
holds one generated variant at a time.

Build profiles still pin Nessie's address: the EAS `device` profile sets
`EXPO_PUBLIC_ADMIN_URL=https://app.nessie.works`, which overrides every
variant, and the direct Android updater reads Nessie's GitHub release. Family
builds therefore use only the default `store` release channel and get their
own EAS profiles in N12; until then build them locally as below.
`mobile/scripts/build-android.mjs` follows `NESSIE_APP_VARIANT` (its package
and Firebase client file), and the family app carries its own iOS build number
(`iosBuildNumber` in `variants/family.js`, 26 since wave 2) so a family build
never moves Nessie's. Local Release builds without a Sentry organisation need
`SENTRY_DISABLE_AUTO_UPLOAD=true` and upload no source maps.

## Identifiers

Ruled by Ondrej on 17 November 2026 and recorded in `mobile/variants/family.js`;
the records that now exist are listed under [Store and service records](#store-and-service-records).

| What | Nessie (unchanged) | Nessie Family |
| --- | --- | --- |
| Display name | Nessie | Nessie Family |
| Expo slug | `nessie` | `nessie-family` |
| iOS bundle identifier | `com.unlikeotherai.nessie` | `works.nessie.family` |
| Android application id | `com.unlikeotherai.nessie` | `works.nessie.family` |
| URL scheme | `nessie` | `nessie-family` |
| Native sign-in callback | `nessie://auth/callback` | `nessie-family://auth/callback` (N4, built in wave 2) |
| Associated domain | none yet (tranche N7 adds `applinks:app.nessie.works`) | `applinks:family.nessie.works` (recorded in N1, applied in N7) |
| Android App Links host | none yet | `family.nessie.works`, path prefix `/app` (N7) |
| Entry address | `https://app.nessie.works` | `https://family.nessie.works/app` |
| Dictation keyboard extension | `com.unlikeotherai.nessie.dictation-keyboard` | `works.nessie.family.dictation-keyboard` |
| Dictation app group | `group.com.unlikeotherai.nessie.dictation` | `group.works.nessie.family.dictation` |
| Share extension (N6) | `com.unlikeotherai.nessie.share` | `works.nessie.family.share` |
| Share app group (N6) | `group.com.unlikeotherai.nessie.share` | `group.works.nessie.family.share` |
| iCloud container | `iCloud.com.unlikeotherai.dictation` (shared) | the same, shared |
| Apple team | `23B7GTLBN7` | `23B7GTLBN7` |
| Firebase project | `nessie-509313` | `nessie-509313`, two more apps |
| EAS project | `@unlikeotherai/nessie` (`7fdf89c0-9fbc-4ca9-9d01-8eeda3efd62c`) | `@unlikeotherai/nessie-family` (`e7c17896-1da4-4af8-8f39-49ae765c63fd`) |
| Android signing | Nessie app-signing and Play upload keys | the same two keys |

The family identifiers live under the product's own domain,
`works.nessie.family`, not under `com.unlikeotherai.nessie`. They are
separate apps for both stores and share no entitlement with Nessie except the
iCloud container. The keyboard extension and the dictation app group are
derived from the bundle identifier by `plugins/with-dictation-keyboard.js`;
the variant records only the bundle identifier, the package and the EAS
project id.

## Look

- Splash, iOS root view, Android window, status and navigation bars:
  `#fff7ec` paper with `#0b172a` ink (dark status-bar icons). The splash shows
  `assets/family/logo/mark.webp`.
- Accent `#0266fa`, used by the native shell before the web publishes its
  theme; after that, the family web shell's `data-shell="family"` tokens drive
  the native chrome through the existing `theme` bridge message, as they do in
  the work app.
- App icon: the mark centred on a `#fff7ec` tile (iOS needs an opaque
  1024-pixel square); the Android adaptive icon uses the transparent mark as
  foreground on the same paper colour, and `assets/family/logo/icon-maskable-512.webp`
  is not used because its navy tile contradicts the paper look. The tiles are
  exported from the supplied mark into `mobile/assets/family/`; no new artwork.
- The light-icon alternate (`AppIconLight`) used by the work app's appearance
  setting gets the same family icon, so the shared icon switch stays valid.

## Native capabilities

What the family needs, in Ondrej's order, and where each stands. Every row is a
capability of both apps.

| Capability | Exists today | New work |
| --- | --- | --- |
| Push: chat messages | Yes: direct APNs/FCM, `DeviceToken`, tap opens the message | APNs topic is one configured value per instance (`PushCredential.apnsTopic`), so a second iOS app cannot receive push. Record the app identifier on each device registration and send with that row's topic from an allowlist (N3). Android needs only the family app added to the same Firebase project. |
| Push: alerts to parents | Yes: `UserAlert` rows push through the same sender | Nothing native beyond N3; the "tell a supervisor" outcome is a server capability of the build contract. |
| Camera and photo picker from the composer | Partly: the WebView's file input opens the system picker on iOS (camera, library, files); Android's chooser needs the `CAMERA` permission for capture | Verify the composer's attach input on both platforms, add Android camera capture, reword the camera and photo permission prompts (they mention only profile photos) in every shipped language (N5). |
| Share into the app | No (only outbound `nessie:share-link`) | iOS share extension and Android `ACTION_SEND` intent filters, a native hand-off to the WebView, and a web "Send to" picker that posts through `POST /api/uploads` into a chat or a list (N6). |
| Deep links from `family.nessie.works/app/...` | No universal or App Links; only the custom scheme for sign-in, dictation and push taps | Associated domains and App Links, `apple-app-site-association` and `assetlinks.json` on the hosts, and routing an opened URL into the WebView through `__nessieNavigate` after stripping the admin base path (N7). |
| Signed-out welcome screen | No: the WebView shows the admin's `/login` | A native welcome overlay shown while the web reports the login route, with actions supplied by the variant: Start your family, Sign in, and a disabled "I have a code" with one line of explanation. The Nessie variant supplies none, so its behaviour is unchanged (N8). |
| Bottom tabs from the web | The parser accepts separate closed work and family lists with fixed native icons and paths. Work requires `channels`; family requires `family-home`. Unknown sections fall back to that list's home. `nessie:screen` accepts the same closed lists (`SCREEN_SECTIONS`). | Updated native builds accept the family list, including members without Safe and Parents. iPhone keeps four plus More; Android adds More after four when the list exceeds six. Arbitrary paths and web-supplied icon keys are not accepted. Native device verification of a signed-in family remains. |
| Admin under a path | Yes (wave 2): recovery reloads use `adminDocumentUrl`, the page routes under `/app` from the shell's `app`, and the iOS cached release is skipped for an entry address with a folder | Nothing further known. |
| Native sign-in callback | Built in wave 2 (see build.md, "Wave 2: Native sign-in"): the shell advertises `authCallbackUrl`, the admin asks for it and names it in `nessie:external-auth`, the API registers `nessie-family://auth/callback` beside the family address, and the Android keyboard reads its app's scheme from the manifest | Live proof needs the API and admin deployed; UOA takes the redirect from the signed config. Earlier text: the shell advertises its callback; the admin forwards it; the API accepts it from a configured allowlist; UOA registers it (N4). iOS should complete before N4, because `ASWebAuthenticationSession` captures its own callback scheme (not yet tried, since the family address is not open); on Android the redirect goes to whichever app owns `nessie://`, so the family app cannot sign in there until N4. The Android dictation keyboard also hard-codes `nessie` for every package other than Nessie Dictation (`DictationKeyboard.kt`); N4 reads the scheme from the app instead. |
| English and Czech native strings | The native catalogues exist in seven languages; two strings name "Nessie" | Product name as a placeholder in shared strings; family-only strings (welcome) in English and Czech (N9). |

## Tranches

**Mechanical** means safe for a less capable coding agent: the shape is fixed
here and the work is repetitive. **Important** means architecture, auth,
push, extensions or signing, for a strong agent with review.

| Id | Tranche | Kind | Depends on |
| --- | --- | --- | --- |
| N1 | The variant: config switch, identifiers, icons, splash, colours, entry address, family permission copy in English and Czech, debug proof | Important (built on `family/native-1`) | none |
| N2 | Shell generalisation: closed family tab list with native icons implemented; admin base path and native verification remain | Important | N1; family web shell (wave 1) to publish its sections |
| N3 | Push per app: app identifier on `DeviceToken`, APNs topic per registration from an allowlist, registration sends `Application.applicationId` | Important | N1; Firebase and APNs inputs from Ondrej |
| N4 | Native sign-in callback per app (shell, admin, API allowlist, UOA redirect registration) | Important | N1; UOA change |
| N5 | Camera and photos from the composer: Android capture, verification on both platforms, permission copy | Important (verification); the copy is mechanical | N1 |
| N6 | Share into the app: iOS share extension plugin, Android intent filters, hand-off bridge, web "Send to" picker | Important | N2, N4 |
| N7 | Universal links and App Links, AASA and assetlinks files, URL routing into the WebView | Important | N2; Android signing certificate digests |
| N8 | Native welcome screen for signed-out people | Important | N2, N4; `/start` on the family site |
| N9 | Native string catalogues: product-name placeholder, family welcome strings in English and Czech | Mechanical | N8 for the welcome keys |
| N10 | Store listing text in English and Czech (name, subtitle, description, keywords, privacy answers draft) | Mechanical | none |
| N11 | Store screenshots per device class from the running family app | Mechanical | N2, N8 |
| N12 | Release pipeline: EAS profiles per variant, Android release script and CI job per variant, Firebase client files per variant, release-signing variables | Important | Ondrej's records and keys |

Files each mechanical tranche touches:

- **N9**: `mobile/src/i18n/locales/*/native.json` (seven catalogues, one new
  `{app}` placeholder in two existing strings and the welcome keys in `en-GB`,
  `en-US` and `cs`), `mobile/src/i18n/native.tsx` if the placeholder needs a
  helper, the catalogue key-parity test.
- **N10**: a new `docs/plans/2026-11-17-family-teams/store-listing.md` with the
  English and Czech text, and `mobile/variants/family/store/` metadata if EAS
  Submit metadata is adopted.
- **N11**: no repository files (screenshots never enter Git); an upload list in
  the tranche report.
- **N5 copy**: `mobile/app.json` base strings, `mobile/locales/*.json`,
  `mobile/variants/family/locales/*.json`, `mobile/src/ios-permission-locales.test.ts`.

## Store and service records

Created on 17 November 2026 from dictator with Ondrej's authorisation. Every
record uses `works.nessie.family`.

| Where | Record | Id |
| --- | --- | --- |
| Apple Developer, team `23B7GTLBN7` | App ID `works.nessie.family` ("Nessie Family"): Push Notifications, Associated Domains, App Groups (`group.works.nessie.family.dictation`), iCloud (Xcode 6 and later, container `iCloud.com.unlikeotherai.dictation`); In-App Purchase is on by Apple's default | `QYCT7JLZCT` |
| Apple Developer | App ID `works.nessie.family.dictation-keyboard` ("Nessie Family Dictation Keyboard"): App Groups (`group.works.nessie.family.dictation`) | `JSFY265B5V` |
| Apple Developer | App group `group.works.nessie.family.dictation`; Xcode-managed development profiles "iOS Team Provisioning Profile: works.nessie.family" and "…: works.nessie.family.dictation-keyboard" | Xcode-managed |
| Google Play, developer account Unlike Other AI | App "Nessie Family", package `works.nessie.family`, English (United Kingdom), app, free | `4972885715425283116` |
| Firebase `nessie-509313` | iOS app "Nessie Family iOS", bundle `works.nessie.family` | `1:62822161273:ios:c2fbd3418848e050582da8` |
| Firebase `nessie-509313` | Android app "Nessie Family Android", package `works.nessie.family`, SHA-256 digests of the Nessie app-signing and Play upload keys | `1:62822161273:android:613da7a2e3864868582da8` |
| Expo, owner `unlikeotherai` | Project `@unlikeotherai/nessie-family`, recorded as `easProjectId` in `mobile/variants/family.js` | `e7c17896-1da4-4af8-8f39-49ae765c63fd` |

How they were made, for the next agent:

- **App IDs and capabilities**: the App Store Connect API with the team key in
  `~/.config/unlikeotherai/signing/appstoreconnect/` (`POST /v1/bundleIds`,
  `POST /v1/bundleIdCapabilities`). The public API cannot create app groups,
  assign them or assign an iCloud container, and Xcode refused that key for
  provisioning ("Authentication failed"). The app group and the container
  assignment were made by Xcode automatic signing with the Apple account
  already signed in to Xcode: `xcodebuild -allowProvisioningUpdates` on a
  throwaway two-target project carrying the family entitlements. It reused the
  existing "Apple Development: Ondrej rafaj (6GG7X3XYL4)" certificate; no
  certificate or key was created.
- **Play and Firebase**: the consoles in Kelpie. Firebase's download button
  does not save a file in Kelpie; the config was taken from the console's own
  `GetIosAppConfig` and `GetAndroidAppConfig` responses.
- **Expo**: `NESSIE_APP_VARIANT=family eas init --force` creates the project
  but cannot write the dynamic config, and it overwrites
  `mobile/app.json`'s `extra` with the family project id and identity. Revert
  `app.json` after it; the id belongs in the variant.

Client files: `mobile/variants/family/GoogleService-Info.plist` and
`mobile/variants/family/google-services.json` exist on dictator, ignored by
`mobile/.gitignore` and never committed. The Android file also lists Nessie's
Android client, as every file from a shared Firebase project does. CI needs
them as base64 secrets when N12 adds family builds.

**Android signing decision.** The family app reuses Nessie's keys found by
`node "$HOME/.config/unlikeotherai/signing/locate.mjs" Nessie`: the
app-signing key (`nessie-app-signing`, SHA-256
`B6:23:2D:20:5D:9B:19:1F:6A:94:74:CF:89:91:83:AA:31:3D:18:73:E8:9C:1D:DC:27:3A:13:06:FF:08:88:70`)
signs directly installed APKs and is the key to give Play App Signing, and the
Play upload key (`nessie-play-upload`, SHA-256
`6D:1B:D7:AE:B8:A2:87:E9:B2:AE:5A:1D:7C:93:57:B2:39:BA:6E:7E:FE:CE:6B:EB:36:2C:D0:06:5A:CC:8D:1B`)
signs AABs. No new key exists. Both digests go into `assetlinks.json` (N7).

**Play binds the package at creation now.** The Create app form asked for the
package name and checked its availability, so `works.nessie.family` is bound
to this Play app already, before any upload. Creation also required ticking
the two per-app declarations (Developer Programme Policies, US export laws);
Play's default "automatic protection" (installer check) was left on.

## What is still left for Ondrej

1. **App Store Connect app record.** The API does not allow creating apps
   (`apps` allows GET and UPDATE only) and no Apple ID is signed in to App
   Store Connect in Kelpie. Create "Nessie Family", iOS, primary language
   English (U.K.), bundle `works.nessie.family`, SKU `nessie-family`, and add
   the Czech localisation. Needed back: the numeric app id for a family
   `submit` profile in `mobile/eas.json` (N12).
2. **Associated domain value.** The App ID has the Associated Domains
   capability; the `applinks:family.nessie.works` entitlement is applied in N7.
3. **Play App Signing at the first upload.** Choose to use the existing
   Nessie app-signing key rather than a Google-generated one, so direct APKs
   and Play installs share one signature and one `assetlinks.json` digest.
4. **Play store setup.** Store listing, content rating, data safety and the
   rest of the dashboard tasks; nothing was filled beyond creation.
5. **APNs**: the existing team key covers the new App ID; nothing new.
6. **UOA**: the API lists `nessie-family://auth/callback` in the signed
   sign-in config's `redirect_urls` wherever the family address is set, the
   same way UOA learnt `https://family.nessie.works/app/login`. Check after the
   deploy that UOA accepts it; nothing manual is expected.
7. **Names**: "Nessie Family" was accepted by Play; App Store availability is
   checked when the record is created.

## Build, install and verify

All native builds run on dictator (macOS is required for iOS; the Android SDK
is installed there). Generated projects are not committed.

Every build needs the Firebase client files, because the Crashlytics plugin
copies them at prebuild and Firebase stops the app at launch without a valid
one. The real family files are the ignored ones under `mobile/variants/family/`
(see [Store and service records](#store-and-service-records)); the
`NESSIE_FAMILY_*` variables below override them with a copy kept elsewhere.

```sh
cd mobile
export LANG=en_US.UTF-8   # CocoaPods fails on Ruby 4 without it
export NESSIE_APP_VARIANT=family
export NESSIE_FAMILY_IOS_GOOGLE_SERVICES_PLIST=<outside-git>/GoogleService-Info.plist
export NESSIE_FAMILY_ANDROID_GOOGLE_SERVICES_JSON=<outside-git>/google-services.json

# iOS simulator debug build. Ad-hoc signing (not CODE_SIGNING_ALLOWED=NO),
# so the keychain works for push registration.
npx expo prebuild --platform ios --clean --no-install
(cd ios && pod install)
xcodebuild -workspace ios/NessieFamily.xcworkspace -scheme NessieFamily \
  -configuration Debug -sdk iphonesimulator -destination 'id=<SIM-UDID>' \
  -derivedDataPath <scratch>/family-ios CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual \
  DEVELOPMENT_TEAM= build
xcrun simctl install <SIM-UDID> <scratch>/family-ios/Build/Products/Debug-iphonesimulator/NessieFamily.app
# Metro needs the variant too: the dev client reads the identity from its manifest.
# --no-dev loads the release entry address instead of the LAN dev server.
npx expo start --dev-client --no-dev --port 8083
# --initialUrl avoids the iOS "Open in" prompt that simctl openurl raises.
xcrun simctl launch <SIM-UDID> works.nessie.family --initialUrl http://localhost:8083

# Android emulator debug build
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
npx expo prebuild --platform android --clean --no-install
(cd android && ./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a)
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb reverse tcp:8083 tcp:8083
adb shell am start -a android.intent.action.VIEW -p works.nessie.family \
  -d 'nessie-family://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8083'
```

Without `NESSIE_APP_VARIANT` the same commands build Nessie (workspace and
scheme `Nessie`, package `com.unlikeotherai.nessie`), reading the client files
from `mobile/GoogleService-Info.plist` (or `NESSIE_IOS_GOOGLE_SERVICES_PLIST`)
and `mobile/google-services.json`. Switching variant needs `--clean`, because
the generated project's name, identifiers and assets change.
`mobile/src/lib/variant-config.test.ts` checks that the Nessie config is
unchanged and that the family config carries every identifier above.

Verification for each tranche: the app launches on an iOS simulator and an
Android emulator, shows the splash and then the entry address, and a second
install of the other variant leaves the first untouched (both icons on the
home screen, separate sign-in). Store and TestFlight builds follow
[Apple TestFlight](../../publishing-apple-testflight.md) and
[Android signing](../../standards/build-and-release.md#android-signing) once
Ondrej's records exist.

## As built

Tranche N1, branch `family/native-1`, 17 November 2026.

- **Switch**: `mobile/app.config.js` passes the shared config through
  `applyAppVariant` in `mobile/variants/index.js`; `resolveAppVariant` reads
  `NESSIE_APP_VARIANT` and fails the build on an unknown name. The family
  identity is `mobile/variants/family.js`; its English and Czech permission
  copy is `mobile/variants/family/locales/{en-GB,en-US,cs}.json` (en-GB is
  also the base `Info.plist` copy).
- **What the variant replaces**: name, slug, scheme, icon, iOS bundle
  identifier, Android package, adaptive icon, the `expo-splash-screen` and
  `with-light-app-icon` plugin options, `locales`, both Firebase client file
  paths, and `extra` (Nessie's EAS project id is replaced by the family
  project's and `extra.nessieVariant` added). Every plugin stays in the same
  order. The associated domain is recorded but not applied (N7).
- **JavaScript**: `mobile/src/app-variant.ts` exports `APP_VARIANT` and
  `ADMIN_URL` (moved from `mobile/src/config.ts`); the pure parsing and
  address resolution live in `mobile/src/lib/variant-identity.ts`;
  `nativeShellPresentationFor` in
  `mobile/src/components/native-shell-presentation.ts` gives the pre-paint
  chrome (paper background, ink text, `#0266fa` accent, `#0149b8` strong
  accent, dark status bar). For Nessie it returns the existing defaults.
- **Artwork**: `mobile/assets/family/icon.png` (the mark at 86% on an opaque
  `#fff7ec` 1024 tile), `adaptive-icon.png` (the mark at 76% on transparent
  1024, inside the adaptive safe zone) and `splash-mark.png` (the mark at
  512). Exported from `assets/family/logo/mark.webp`; `.gitignore` admits
  `mobile/assets/family/*.png`.
- **Tests**: `mobile/src/lib/variant-config.test.ts` (six tests, in the
  package `test` glob).
- **Generated identity, checked after prebuild** (identifiers as changed on
  `family/native-2`): iOS project `NessieFamily`, `PRODUCT_BUNDLE_IDENTIFIER`
  `works.nessie.family`, keyboard extension
  `works.nessie.family.dictation-keyboard`, app group
  `group.works.nessie.family.dictation` in both entitlements files, the iCloud
  container `iCloud.com.unlikeotherai.dictation`, URL schemes `nessie-family`
  and `exp+nessie-family`, display name "Nessie Family"; Android
  `applicationId` and `namespace` `works.nessie.family`, `app_name` "Nessie
  Family", scheme `nessie-family`; both prebuilds copy the real family
  Firebase client files.
- **Nessie unchanged**: built without the variant on the same checkout, the
  iOS simulator app is `com.unlikeotherai.nessie`, "Nessie", schemes
  `nessie` and `com.unlikeotherai.nessie`, with its original permission copy;
  the Android debug APK is `com.unlikeotherai.nessie`, label "Nessie",
  version 0.1.3 (6), scheme `nessie`.
- **Seen on devices**: both apps installed side by side on one iOS simulator
  and on one Android
  emulator with their own icons and names. The splash is paper with the mark
  on both platforms. The first screen is the shell's native connection
  recovery ("Can't reach Nessie", Retry), because
  `https://family.nessie.works/app` answers 503; the family app's WebKit
  storage holds only the `family.nessie.works` origin. On Android the
  recovery screen is white rather than paper, because the shell adopts the
  loaded page's background through the existing `theme` bridge message and
  the 503 page is plain white; the real family shell's theme will drive it.
  "Can't reach Nessie" names the wrong product in the family app (N9).

Not done in N1, by design: welcome screen, tabs, push per app, sign-in
callback, share, links and the store records (tranches N2 to N12).

### N9: app names in shared native strings

The update title and connection recovery title use `{app}` in all seven native
catalogues. `mobile/src/app-variant.ts` exports `APP_DISPLAY_NAME` from the
Expo config's `name` (Nessie when the manifest is absent). Native copy fills
that placeholder through `mobile/src/lib/native-app-copy.ts`, including the
default context copy; other placeholders such as `{version}` stay untouched.
Neither title refers to the company or Nessie Computer. No such references
exist in these seven native catalogues, so none were retained there.

The key and placeholder parity checks and both-name coverage live in
`mobile/src/lib/native-app-copy.test.ts`; `variant-config.test.ts` also checks
the names from the generated configs. The connection recovery browser fixture
fills the same placeholder and its journey checks both names. These checks
need to run on a test-capable host; this implementation on Minis ran only
`node scripts/lint-translations.mjs` and `node scripts/lint-test-globs.mjs`.
Native device and browser visual verification remain pending. Family welcome
strings belong to N8 and are outside this product-name change.

## Native throughout (December 2026)

Branch `t3/family-fully-native`. The family variant no longer mounts the web
view. `mobile/FamilyApp.tsx` mounts one native root (`NessieFamily`), and that
root draws sign-in, the tab bar or side column and every family screen. The
only step on the web is the provider's sign-in page: the system sign-in sheet
on iOS, a browser tab on Android.

- **iOS**: `ios/Family/App/` holds the root (`FamilyRootController`), the
  session and its stored sign-in (`FamilySession`, `FamilyCredentialStore`),
  the sign-in exchange (`FamilyAuthClient`) and the shell
  (`FamilyShellController`: a stack of screens for each section, a tab bar on
  an iPhone, a side column on an iPad). `ios/Family/` holds the screens.
- **Android**: `android/.../chat/family/app/` holds the same parts in Compose
  (`FamilyApp`, `FamilyShell`, `FamilyAuthClient`, `FamilyCredentialStore`),
  and `android/.../chat/family/` the screens. A phone gets the tab bar, a
  tablet from 700 dp the side column.
- **Screens**: every address in `admin/src/family/shell/routes.tsx` has a
  native screen on both, built from the mobile design system only. The words
  are the web's: `interface/family-strings.mjs` writes them from the web's
  family locales into `ios/Family.xcstrings`, and Android's build makes its
  pages' words from that file.
- **Who opens what**: the menu follows the person's presentation (grown-up,
  child, young child). An address for Parents or the Safe opens Home for
  anyone it is not for, as the web's section gate does.
- **Sign-in**: `GET /api/auth/providers`, PKCE (S256), the provider's page
  with `nessie-family://auth/callback`, `POST /api/auth/session` with the
  native client header, then `POST /api/auth/refresh` with a credential that
  works once. Builds up to 27 keep the hand-off from the old web sign-in.
- **Checks**: [the native family gate](../../testing/focused-gates/family-native.md)
  walks both apps over an example family.

Left out on purpose: a note that holds pictures, tables or checklists only
reads, a note's attachments are not listed, Plan only reads, Setup offers no
"another email", and Help opens the website in the phone's browser.
