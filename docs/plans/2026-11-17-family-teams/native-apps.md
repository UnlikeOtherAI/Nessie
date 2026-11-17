# Nessie Family: native iOS and Android apps

The plan for the Nessie Family phone and tablet apps. It follows the
[build contract](build.md): family is only an interface, so the family app is
the existing Nessie mobile app with a different identity, and every native
capability added for it is a capability of both apps. The variant itself
(tranche N1 below) is built on `family/native-1`; everything else is planned
here.

## How the apps are built today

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

## Identifiers

Proposed here, recorded in `mobile/variants/family.js`, registered nowhere yet.

| What | Nessie (unchanged) | Nessie Family |
| --- | --- | --- |
| Display name | Nessie | Nessie Family |
| Expo slug | `nessie` | `nessie-family` |
| iOS bundle identifier | `com.unlikeotherai.nessie` | `com.unlikeotherai.nessie.family` |
| Android application id | `com.unlikeotherai.nessie` | `com.unlikeotherai.nessie.family` |
| URL scheme | `nessie` | `nessie-family` |
| Native sign-in callback | `nessie://auth/callback` | `nessie-family://auth/callback` (tranche N4) |
| Associated domain | none yet (tranche N7 adds `applinks:app.nessie.works`) | `applinks:family.nessie.works` (recorded in N1, applied in N7) |
| Android App Links host | none yet | `family.nessie.works`, path prefix `/app` (N7) |
| Entry address | `https://app.nessie.works` | `https://family.nessie.works/app` |
| Dictation keyboard extension | `com.unlikeotherai.nessie.dictation-keyboard` | `com.unlikeotherai.nessie.family.dictation-keyboard` |
| Dictation app group | `group.com.unlikeotherai.nessie.dictation` | `group.com.unlikeotherai.nessie.family.dictation` |
| Share extension (N6) | `com.unlikeotherai.nessie.share` | `com.unlikeotherai.nessie.family.share` |
| Share app group (N6) | `group.com.unlikeotherai.nessie.share` | `group.com.unlikeotherai.nessie.family.share` |
| iCloud container | `iCloud.com.unlikeotherai.dictation` (shared) | the same, shared |
| Apple team | `23B7GTLBN7` | `23B7GTLBN7` |
| Firebase project | `nessie-509313` | `nessie-509313`, two more apps |

The family identifiers nest under `com.unlikeotherai.nessie` as the desktop
app (`com.unlikeotherai.nessie.desktop`) already does. They are separate apps
for both stores; the prefix carries no shared entitlement.

## Look

- Splash, iOS root view, Android window, status and navigation bars:
  `#fff7ec` paper with `#0b172a` ink (dark status-bar icons). The splash shows
  `assets/family/logo/mark.png`.
- Accent `#0266fa`, used by the native shell before the web publishes its
  theme; after that, the family web shell's `data-shell="family"` tokens drive
  the native chrome through the existing `theme` bridge message, as they do in
  the work app.
- App icon: the mark centred on a `#fff7ec` tile (iOS needs an opaque
  1024-pixel square); the Android adaptive icon uses the transparent mark as
  foreground on the same paper colour, and `assets/family/logo/icon-maskable-512.png`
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
| Bottom tabs from the web | Partly: `nessie:navigation-tabs` exists, but the native parser accepts only built-in ids with fixed paths and requires `channels` | Let the web publish any authorized internal path with an icon key from the shared `@nessie/screen-bar` icon table; drop the `channels` requirement; default to the first published tab. Then the family shell publishes Home, Chat, Lists, Calendar and the rest, and iPhone shows four plus More, Android four plus More (N2). |
| Admin under a path | No: the shell resolves reload and recovery URLs with `new URL(path, ADMIN_URL)`, which drops `/app` | Treat the entry address's path as the admin base path everywhere the shell builds a URL (N2). |
| Native sign-in callback | Fixed `nessie://auth/callback` in the shell, the admin (`external-auth.ts`, `external-auth-callback.ts`) and the API (`uoa-auth.ts`) | The shell advertises its callback; the admin forwards it; the API accepts it from a configured allowlist; UOA registers it (N4). iOS should complete before N4, because `ASWebAuthenticationSession` captures its own callback scheme (not yet tried, since the family address is not open); on Android the redirect goes to whichever app owns `nessie://`, so the family app cannot sign in there until N4. The Android dictation keyboard also hard-codes `nessie` for every package other than Nessie Dictation (`DictationKeyboard.kt`); N4 reads the scheme from the app instead. |
| English and Czech native strings | The native catalogues exist in seven languages; two strings name "Nessie" | Product name as a placeholder in shared strings; family-only strings (welcome) in English and Czech (N9). |

## Tranches

**Mechanical** means safe for a less capable coding agent: the shape is fixed
here and the work is repetitive. **Important** means architecture, auth,
push, extensions or signing, for a strong agent with review.

| Id | Tranche | Kind | Depends on |
| --- | --- | --- | --- |
| N1 | The variant: config switch, identifiers, icons, splash, colours, entry address, family permission copy in English and Czech, debug proof | Important (built on `family/native-1`) | none |
| N2 | Shell generalisation: web-published tabs with shared icon keys, admin base path | Important | N1; family web shell (wave 1) to publish its sections |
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

## What only Ondrej can do

No record is created by an agent. Each item lists the inputs the build needs
back.

1. **Apple Developer**: register the App IDs
   `com.unlikeotherai.nessie.family` (Push Notifications, Associated Domains,
   App Groups, iCloud with `iCloud.com.unlikeotherai.dictation`) and
   `com.unlikeotherai.nessie.family.dictation-keyboard` (App Groups), later
   `com.unlikeotherai.nessie.family.share` (App Groups); create the app groups
   `group.com.unlikeotherai.nessie.family.dictation` and (N6)
   `group.com.unlikeotherai.nessie.family.share`. Needed back: confirmation
   that the identifiers exist; EAS manages the profiles.
2. **App Store Connect**: a new app record "Nessie Family" (iOS, primary
   language English (UK), Czech localisation, SKU of his choice). Needed back:
   the numeric App Store Connect app id for `submit.production.ios.ascAppId`.
3. **APNs**: the existing team key works for every app of the team; nothing
   new unless he prefers a separate key. Needed back: nothing, or the key id.
4. **Firebase (`nessie-509313`)**: add an iOS app
   `com.unlikeotherai.nessie.family` and an Android app
   `com.unlikeotherai.nessie.family`. Needed back: the two client files
   (`GoogleService-Info.plist`, `google-services.json`), placed outside Git as
   `mobile/variants/family/GoogleService-Info.plist` and
   `mobile/variants/family/google-services.json` (ignored), and for CI as
   base64 secrets.
5. **Expo**: `eas init` for slug `nessie-family` under the `unlikeotherai`
   owner. Needed back: the EAS project id for `extra.eas.projectId`.
6. **Google Play Console**: a new app "Nessie Family", package
   `com.unlikeotherai.nessie.family`. Decide whether the family app has its
   own app signing key (recommended: a dedicated key, generated and held like
   the Nessie key) and its upload key. Needed back: where the keystore lives
   for `locate.mjs`, the alias, and the SHA-256 certificate digests of the app
   signing and upload keys for `assetlinks.json`.
7. **UOA**: allow the redirect URI `nessie-family://auth/callback` for
   Nessie's client (N4).
8. **Names**: confirm "Nessie Family" is available on both stores.

## Build, install and verify

All native builds run on dictator (macOS is required for iOS; the Android SDK
is installed there). Generated projects are not committed.

Every build needs the Firebase client files, because the Crashlytics plugin
copies them at prebuild and Firebase stops the app at launch without a valid
one. Until Ondrej registers the family apps, a local debug build can use
placeholder files kept outside the repository: any `google-services.json`
naming the right package, and a `GoogleService-Info.plist` naming the right
bundle with a 39-character `API_KEY` beginning `AIza` (a shorter key throws
`com.firebase.installations` at launch). Push and crash reporting do not
work with placeholders.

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
xcrun simctl launch <SIM-UDID> com.unlikeotherai.nessie.family --initialUrl http://localhost:8083

# Android emulator debug build
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
npx expo prebuild --platform android --clean --no-install
(cd android && ./gradlew :app:assembleDebug -PreactNativeArchitectures=arm64-v8a)
adb install -r android/app/build/outputs/apk/debug/app-debug.apk
adb reverse tcp:8083 tcp:8083
adb shell am start -a android.intent.action.VIEW -p com.unlikeotherai.nessie.family \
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
  paths, and `extra` (Nessie's EAS project id is removed and
  `extra.nessieVariant` added). Every plugin stays in the same order. The
  associated domain is recorded but not applied (N7).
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
  512). Exported from `assets/family/logo/mark.png`; `.gitignore` admits
  `mobile/assets/family/*.png`.
- **Tests**: `mobile/src/lib/variant-config.test.ts` (six tests, in the
  package `test` glob).
- **Generated identity, checked after prebuild**: iOS project `NessieFamily`,
  `PRODUCT_BUNDLE_IDENTIFIER` `com.unlikeotherai.nessie.family`, keyboard
  extension `com.unlikeotherai.nessie.family.dictation-keyboard`, app group
  `group.com.unlikeotherai.nessie.family.dictation`, URL schemes
  `nessie-family` and `exp+nessie-family`, display name "Nessie Family";
  Android `applicationId` and `namespace` `com.unlikeotherai.nessie.family`,
  `app_name` "Nessie Family", scheme `nessie-family`.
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
