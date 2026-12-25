# Nessie mobile UI

One design system for native screens, in three halves:

- `NessieUI`, a Swift package for iOS and iPadOS 17 (SwiftUI).
- `works.nessie.ui`, a Gradle module for native Android screens (Kotlin, Jetpack Compose).
- `@nessie/mobile-ui`, a React Native package for the few screens both apps share, such as sign-in
  and the notices over a screen.

All three are generated from the same tokens and icon names, have the same components under the
same names, and ship a gallery with the same pages. The library imports nothing from Nessie, so
another app can use it as it is.

The rules for using and changing it in Nessie are in
[docs/standards/mobile-design-system.md](../../docs/standards/mobile-design-system.md).
Open the always-up-to-date interactive screenshot and component catalogue at
[docs/design-system/mobile-ui/index.html](../../docs/design-system/mobile-ui/index.html)
([guide](../../docs/design-system/mobile-ui/README.md)).

## Workflow canvas

`NessieWorkflowCanvas` takes steps in logical points, labelled links and localised control labels.
It owns the viewport and drag preview. Apply the final position or destination in the host.
Tapping an output without dragging requests a destination picker. Omit move and connection
callbacks for read-only use. See `example-workflow` for the editable diagram and step list.

For a graph without positions, pass a `NessieDiagram` of nodes, links and groups instead. The canvas places the
nodes in layers in the direction you name.

## Drawings and pages

`NessieVectorImage` draws an SVG file from a `NessieVectorDocument`. `NessieDrawnPage` draws a laid out page from a
`NessieDrawnDocument`, whose JSON shape is `src/containers/drawnPage.ts`. Neither runs or fetches anything: the host
reads the file and hands over the pictures. The React Native halves are simpler; their comments say what they leave out.

## What is in the folder

| Path | What it is |
| --- | --- |
| `tokens/tokens.json` | spacing, radius, sizes, type roles, motion, elevation, the colour roles and the light and dark themes |
| `tokens/icons.json` | every icon name with its SF Symbol and its Material glyph, by name and by codepoint |
| `scripts/generate.mjs` | writes the Swift, Kotlin and TypeScript token sources from the JSON |
| `ios/Sources/NessieUI/` | the SwiftUI components, by family |
| `ios/Sources/NessieUIGallery/` | the SwiftUI gallery pages and example screens |
| `ios/GalleryApp/` | an XcodeGen app that shows the gallery and writes the pictures |
| `android/nessie-ui/` | the Compose components, package `works.nessie.ui` |
| `android/nessie-ui-gallery/` | the Compose gallery pages and example screens |
| `android/gallery-app/` | an Android app that shows the Compose gallery |
| `src/` | the React Native components, by family |
| `src/gallery/` | the React Native gallery pages and example screens |
| `expo-gallery/` | an Expo app that shows the React Native gallery on Android |
| `catalogue/components.json` | every component: its name on each platform, where it is shown, whether it is approved |
| `scripts/check-catalogue.mjs` | fails when the libraries, the galleries and the catalogue disagree |
| `scripts/build-catalogue.mjs` | builds and validates `docs/design-system/mobile-ui/index.html`, tracked change history and screenshots |
| `android/scripts/capture-snapshots.mjs` | runs the Compose gallery exporter on an Android emulator/device for phone + tablet PNGs |

## Use it

Swift, in `Package.swift` or Xcode: add this folder as a local package and depend on `NessieUI`.

For CocoaPods, point the local `NessieUI` pod at this folder. The static pod compiles the same
Swift sources as the library target for iOS 17 and leaves out the gallery. In a React Native
host that declares the pod manually, disable iOS autolinking for `@nessie/mobile-ui` in
`react-native.config.js` so CocoaPods sees one source for the pod.

```swift
import NessieUI

struct TicketsScreen: View {
  var body: some View {
    NessieScreen(surface: .grouped) {
      NessieSection("Open") {
        NessieListRow("Split the invoice", subtitle: "Ana Novak", accessory: .chevron) { open() }
      }
    }
    .nessieTopBar("Tickets")
  }
}

// Once, at the root of the app:
RootView().nessieTheme(.builtIn(colorScheme)).environment(\.nessieStrings, strings)
```

Compose: include the module by path and depend on it. It needs Kotlin 2 and brings the Compose
compiler plugin itself; it takes `compileSdkVersion`, `minSdkVersion` and `kotlinVersion` from the
host's `rootProject.ext`, and Compose from the BOM in its `build.gradle`.

```groovy
// settings.gradle
include ':nessie-ui'
project(':nessie-ui').projectDir = new File(rootDir, '../../packages/mobile-ui/android/nessie-ui')
// the app's build.gradle
implementation project(':nessie-ui')
```

```kotlin
import works.nessie.ui.*

@Composable
fun TicketsScreen(open: () -> Unit) {
    NessieScreen(surface = NessieScreenSurface.Grouped, topBar = { NessieTopBar("Tickets") }) {
        NessieSection(title = "Open") {
            NessieListRow(
                "Split the invoice",
                subtitle = "Ana Novak",
                accessory = NessieRowAccessory.Chevron,
                onClick = open,
            )
        }
    }
}

// Once, at the root of the app:
NessieTheme(theme = nessieSystemTheme(), strings = strings) { App() }
```

The bars keep clear of the system bars by themselves. A host that has already made room for them
consumes those insets before it shows a `NessieScreen`.

Margins: a `NessieSection` gives a button or a field that stands directly in it the room of a row, on
both platforms. In Compose a scrolling `NessieScreen` or `NessieSheet` also gives text, buttons and
fields that stand directly in it the page margin, unless they are given a modifier of their own. In
SwiftUI put `nessiePageMargin()` on them.

React Native: depend on `@nessie/mobile-ui` (`workspace:*` in this repository). It needs `react`,
`react-native`, `react-native-safe-area-context` and `@expo/vector-icons` from the app.

```tsx
import { NessieListRow, NessieScreen, NessieSection, NessieThemeProvider, NessieTopBar, builtInTheme } from '@nessie/mobile-ui'

function TicketsScreen() {
  return (
    <NessieScreen surface="grouped" topBar={<NessieTopBar title="Tickets" />}>
      <NessieSection title="Open">
        <NessieListRow title="Split the invoice" subtitle="Ana Novak" accessory={{ kind: 'chevron' }} onPress={open} />
      </NessieSection>
    </NessieScreen>
  )
}

// Once, at the root of the app, inside a SafeAreaProvider:
<NessieThemeProvider theme={builtInTheme(scheme)} strings={strings}>{app}</NessieThemeProvider>
```

A host with its own colours builds a theme from CSS strings: `NessiePalette.applying(_:)` in Swift
and in Kotlin, `applyPalette` in TypeScript. Every word a person reads is passed in already
translated; the few words components say themselves come from `NessieStrings`.

### Conversations

Use `NessieConversationRow` for each chat. Pair `sourceIcon` with a translated `sourceLabel`
or omit both. Pass the latest message or progress as `preview` and the current state as either
`runningLabel` or `failedLabel`. Pass `unreadCount` and a translated `unreadLabel` with the full
count. A screen reader should announce “124 unread” even when the badge shows “99+”.

Use `NessieMessageRow` for the transcript. The host can supply an authenticated portrait,
an `onAuthor` action and a `trailing` control in place of the default menu. Keep the message
body, including cards and attachments, in the content slot. To show reactions before the
reply link, put `NessieReactionChip` and `NessieReplySummary` there in that order. Pass the
translated reaction label and disable the chip while the change is pending. The reply
summary accepts a participant view in place of initials and a translated full unread count.
Use `NessieTranscriptDivider` at the day and unread boundaries determined by the host.

The `conversation` gallery page shows three selectable rows. Check that one tap moves the
highlight and that a screen reader announces the selected row as a single button. The last
`NessieComposer` on that page shows a send in progress. With `isBusy` set, the draft stays
visible and read-only. The host owns the draft and decides when to clear it.

## See it

**iOS.** On a Mac with Xcode, XcodeGen and SwiftLint:

```sh
cd ios/GalleryApp && xcodegen generate && open NessieGalleryApp.xcodeproj   # run it on a simulator
ios/scripts/verify.sh                                                       # lint, tests, pictures
```

`verify.sh` writes `ios/.artifacts/snapshots/<phone|tablet>/<page id>-<light|dark>.png`, one for
every gallery page in both themes across phone and tablet layouts. Through Builderella it is the
`ios` recipe: `bella submit -C packages/mobile-ui --project nessie --lan-only ios`, and the
pictures are the job's artifacts. The run takes the gallery off the simulator and shuts down a
simulator it booted; `NESSIE_UI_KEEP_APP=1` leaves the gallery installed for a walkthrough by hand.

**Android, Compose.** On a machine with an Android SDK and a JDK 17 or newer:

```sh
node android/scripts/verify.mjs              # unit tests, compile with warnings as errors, the gallery app
node android/scripts/capture-snapshots.mjs   # export phone + tablet PNGs in light and dark from a connected emulator
adb install -r android/gallery-app/build/outputs/apk/debug/gallery-app-debug.apk
```

After capturing snapshots, rebuild the always-up-to-date HTML catalogue in the repository:

```sh
pnpm mobile-ui:catalogue -- --ios-snapshots <ios-dir> --android-snapshots <android-dir>
pnpm lint:mobile-ui
```

Through Builderella it is the `compose` recipe, and the app is the job's artifact. The app opens on
the index. A link opens one page in one theme, which is how the pictures of a changed page are
taken: `nessieui://gallery/<page id>?scheme=dark`. A host app can show the same gallery in a debug
build: include `android/nessie-ui-gallery` beside the library and call `NessieGallery()`.

**Android, React Native.** The gallery runs in Expo Go, so there is nothing to compile:

```sh
cd expo-gallery && npm install && npx expo start --android
```

It opens on the running emulator or a connected phone. The switch at the top changes the theme.
A link opens one page in one theme, which is how the pictures of a changed page are taken:
`exp://<host>:8081/--/<page id>?scheme=dark`, for example `/--/example-list?scheme=dark`.

## Change it

1. Tokens or icons: edit the JSON, then `node scripts/generate.mjs --write`.
2. A component: write it in `ios/Sources/NessieUI/<family>/`, in
   `android/nessie-ui/src/main/kotlin/works/nessie/ui/` and in `src/<family>/`, add a specimen to
   the same gallery page in all three, and add it to `catalogue/components.json` as
   `"status": "proposed"`.
3. Check: `node scripts/generate.mjs && node scripts/check-catalogue.mjs` (in Nessie,
   `pnpm lint:mobile-ui`). The Builderella recipes in this folder do the rest: `rn` adds
   TypeScript and the unit tests, `ios` adds SwiftLint, the Swift tests and the pictures, `compose`
   adds the Kotlin unit tests, the Compose compile and the gallery app, and `android-bundle`
   bundles the React Native gallery. In Nessie, the root recipe `mobile-ui` runs ESLint, the
   typecheck and the tests inside the workspace.
4. Show the pictures to the developer. Only they set a component to `"approved"`.
