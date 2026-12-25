# Taking the web engine out

What is deleted once the second audit is closed and both apps have been driven on devices, and what must stay. Counted on
2026-12-24 by following the imports from `mobile/App.tsx` with `PageShell` left out.

Status: done on branch `t3/native-no-web-engine`. Three things differ from the lists below. The stored admin release on the
server side (`admin/scripts/native-admin-bundle.mjs`, its nginx rules, `test:native-admin-cache` and
`scripts/native-admin-update-menu.test.mjs`) stays, because the desktop app and older phones use it. `present-web` became
`open-or-missing`. Expo also linked `@expo/dom-webview` and `@expo/log-box` into every build; `mobile/package.json` now
excludes both.

## Table of Contents

- [Order](#order)
- [React Native side](#react-native-side)
- [Swift and Kotlin side](#swift-and-kotlin-side)
- [Build, packages and tests](#build-packages-and-tests)
- [Design system](#design-system)
- [Stays](#stays)
- [The check that keeps it out](#the-check-that-keeps-it-out)

## Order

1. The app's own frame first: `NativeShellFrame` still renders for the core. Its page half goes and the core half stays.
2. Then the files nothing imports, then the native holders and dead action ids, then packages, patches and plugins.
3. The check goes in with the last deletion, in the same pull request.

## React Native side

- `mobile/src/PageShell.tsx` (1,100 lines), `mobile/src/core/enabled.ts` and the choice between two shells in `mobile/App.tsx`.
- `mobile/src/components/`: `MobileAdminWebView`, `NativeChatPreview`, `NativeConnectionRecovery`, `MobileRecoveryBoundary` and the
  page's half of `NativeShellFrame`, `native-shell-presentation`, `native-focus-chrome`, `NativeLaunchSplash`, `NativeTeamAvatar`,
  `IpadNativeAccountMenu`, `IpadNativeTabBar` and `NativeChatCapabilities`.
- `mobile/src/lib/`: `webview-*`, `native-webview-actions`, `native-shell-message-handler`, `native-shell` (the injected script),
  `native-phone-navigation`, `native-push-navigation`, `native-load-recovery`, `native-app-icon`, `native-link-share`,
  `native-voice-call`, `native-tab-index-change`, `haptics`, `use-native-boot-recovery`, `use-native-kelpie`, `use-native-phone-back`,
  and `keyboard-overlap`, `android-keyboard`, `status-bar` where only the page read them.
- The React Native Android screens in `mobile/modules/nessie-chat/android-ui/` (about 19,500 lines) with `platform.android.ts`. Only
  the page's path mounts them; the core draws Compose. `ConversationTheme` and `strings` are the two parts the core imports.
- The JavaScript entry of `mobile/modules/nessie-voice-call` where only the page started a call.

## Swift and Kotlin side

- `ios/PhoneStackWeb.swift` with `WebViewKeeper`, and its owner in `PhoneStack.swift`.
- Action ids that only the page answered: `wake-web`, `presented`, `unavailable`, `present-web`. The core opens an address natively or
  says that it can't, so `present-web` becomes that action's own name.
- `AndroidSessionStart.kt` reads the old page's refresh cookie through `android.webkit.CookieManager`. The core keeps its own
  credential, so the file goes with the page.
- `NessieChatModule.kt` and `AndroidPagesModule.kt`: the entry points that only `PageShell` called.

## Build, packages and tests

- `react-native-webview` in `mobile/package.json`, its patch in `mobile/patches/` and the entry in `pnpm-workspace.yaml`.
- `expo-haptics` when no other file imports it. Touch feedback comes from Swift and Compose.
- The stored admin page: `mobile/native-admin-cache/`, `mobile/modules/nessie-admin-cache/`, `mobile/plugins/with-native-admin-cache.js`,
  its line in `mobile/app.json`, `mobile/test/native-admin-cache-probe/`, `scripts/native-admin-update-menu.test.mjs` and the script in
  `admin/package.json`.
- Tests of the deleted files, and the Admin tests that read `PageShell.tsx` and `NativeShellFrame.tsx`.
- Docs under `docs/testing/native-admin-cache/`, `docs/navigation/` and `docs/standards/` that describe the page behind the screens.

## Design system

`NessieHTMLPreview` in Swift, Compose and React Native, its test, its gallery entries and its catalogue pictures. The gallery's
snapshot tools (`GallerySnapshots.swift`, `SnapshotExporter.kt`) wait for a web view to load only because of that component.

## Stays

- `mobile/modules/nessie-kelpie`: a browser that agents drive. It never shows Nessie's own screens.
- `mobile/src/admin-host/` and its stand-ins: React controllers in Hermes, with no engine.
- System browser and system sign-in sheets, Quick Look on iOS.
- `admin/`'s half of the bridge, for installed older apps.

## The check that keeps it out

`scripts/lint-no-web-engine.mjs`, run by `pnpm lint`: fails when a tracked file under `mobile/` or `packages/mobile-ui/`, outside
`mobile/modules/nessie-kelpie/`, names `WKWebView`, `import WebKit`, `android.webkit`, `UIWebView`, `androidx.webkit` or
`react-native-webview`, and when a manifest there or the workspace patches depend on one.
