# Tablet sidebar navigation verification

This page covers tablets that show the page's own rail and list column: Android
tablets, and an iPad build without its own columns. An iPad preview build that
advertises `nativeStack` draws the sections, the list and the bar itself; see
[the native stack](../navigation/native-stack.md#ipad).

Tablet sidebar navigation: `pnpm --filter @nessie/admin test:e2e:tablet-sidebar`
checks the production router with a tablet/phone native bridge, section changes,
portrait/landscape/narrow windows and keyboard-height resizing. Native shell
metadata is covered by `@nessie/mobile#test`; compile the mobile TypeScript
and run native device checks when the wrapper changes.

The admin unit suite (`@nessie/admin#test` through Turbo) also pins native shell
bar publication and creation controls to phone/legacy wrappers, excluding
tablets that advertise the web sidebar. Export DATABASE_URL for Turbo runs.

Native toolbar coverage runs the same browser journey with `TABLET_NATIVE_TOOLBAR=1`.
It requires no sidebar account trigger, publishes the native account menu on
every tablet route, and opens its canonical web menu including Sign out. Phone
contexts retain their existing tabs and headers.

`pnpm --filter @nessie/admin test:e2e:tablet-team-menu` checks the iPad and
Android tablet team buttons' real screen-bar bridge in portrait, landscape,
narrow multitasking and keyboard-height windows. It uses the iPad's supplied
offset and Android's fixed 16-pixel leading inset. Their shared Teams popover
must open below the toolbar at the left coordinate supplied by native chrome,
remain within the viewport,
dismiss on an outside tap, and use a fresh coordinate when reopened. Selecting
the active team closes it; the account menu retains its top-right anchor.
The journey uses workspace sources and synthetic UOA directory responses, saves
screenshots outside the checkout, and never runs in CI. Set
`TABLET_TEAM_MENU_BASELINE=1` only to capture matching screenshots of the base
revision; that mode does not claim the placement checks passed.

On tablets advertising the native toolbar, the rail's Create new plus is its
last control: it sits 8 CSS pixels above the safe-area/dock clearance, without
the account footer's extra gap. Check portrait and landscape, tap the plus and
confirm the Create menu fits on screen. Browser and older wrapper account
footers retain their spacing; phone tab layouts do not use this rail.

For native runtime verification, `mobile/test/tablet-native/server.mjs` serves
the same HTTP fixtures to the actual WebView on LAN port 6517. Set
`TABLET_NATIVE_ADMIN_DIST` to a production-format admin bundle, or use the
worktree Vite server at `TABLET_NATIVE_VITE_URL` (default port 6515). This
fixture uses a synthetic account and must never be published. Its diagnostic
endpoint reports only fixture page state and request paths.

Build the mobile JavaScript bundle with `EXPO_PUBLIC_ADMIN_URL` pointing at
the fixture; reset Metro cache when changing this value and verify the built
URL before installation. A compatible existing native simulator container can
run that bundle when no native module inputs changed; record its provenance
separately from the JavaScript revision. This is a test candidate, never a
redistributable signed release.

`node mobile/test/tablet-native/create-ios-project.mjs <output>` generates a
standalone XCTest UI runner for the installed `com.unlikeotherai.nessie` app.
Run `testTabletUserMenu` on an existing iPad simulator and `testPhoneTabs` on
an existing iPhone simulator. It checks the single top-right native menu,
Sign out, dismissal and retained phone tabs. Run `testTabletLandscapeMenu`
separately; it requires the app frame to become landscape, so a simulator
that ignores rotation cannot produce a false pass or mislabeled screenshot. Use
`testCaptureBase` only to record matching base screenshots. Keep all of these
UI checks local; none belong in CI.

On iPhone Duo with iOS 27.1 or later, the main UIKit scene uses hinge updates
to admit landscape while the inner display is in use. On an existing Duo in
Device Hub, open Nessie upright, unfold it, rotate it and verify the content
turns with the inner display. Fold it while turned and verify the outer
display uses portrait. Reopen it and verify the same screen is still present.
The split phone chrome uses the window size so it can appear on the inner
display even when React Native still reports the outer screen dimensions.
Use an ordinary iPhone and an iPad to check the phone portrait lock and iPad
rotation. For sign-in evidence, use the welcome screen or the empty sign-in
form. Use synthetic data for captures showing signed-in chrome.

On the Duo, verify all available destinations appear in the side rail
on the cover and inner displays. Open a channel through the rail, then
check the team switcher, project disclosure, creation control and chat
composer clear the corners, status indicators and rail. Check that folding,
unfolding and rotating preserve the selected destination without leaving
an empty tab-bar strip at the bottom.

Use a loopback origin for native fixtures: Safari requires a secure context for
`crypto.randomUUID`. Forward the fixture to the Mac with SSH `-R` and use
`http://127.0.0.1:<port>`; Android uses `adb reverse`. Keep immutable archived
HTML unmodified when using production-format bundles, so cache integrity and
recovery remain real. The shared tablet fixture supplies the account status
array explicitly; a generic object is not a valid statuses response.

Android prebuild pins Gradle 8.14.3 with its distribution checksum through
`with-android-gradle-version`; the current React Native Foojay plugin cannot
run on Gradle 9. On Windows, use a short checkout path for CMake. If a drive
alias leaves workspace package junctions outside Metro's project root, export
the release bundle from the physical checkout with Expo `export:embed` first.
For a local candidate only, a temporary Gradle init script can replace the
bundle task's action with a checked copy into that task's `jsBundleDir` and
`resourcesDir` outputs (`generated/assets/react/release` and
`generated/res/react/release` in React Native 0.83). Keep the task in the
graph so Android's generated-source providers resolve. Inspect the APK for
`assets/index.android.bundle` and verify its bytes against the export before
installing. Do not change third-party packages or ship a fixture-origin
candidate. Verify the existing app signing certificate, then use `adb reverse`
on the owned emulator.
