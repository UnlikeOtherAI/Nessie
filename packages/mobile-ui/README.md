# Nessie mobile UI

One design system for native screens on two platforms:

- `NessieUI`, a Swift package for iOS and iPadOS 17 (SwiftUI).
- `@nessie/mobile-ui`, a React Native package for Android, and for React Native chrome on iOS.

Both are generated from the same tokens and icon names, have the same components under the same
names, and ship a gallery with the same pages. The library imports nothing from Nessie, so another
app can use it as it is.

The rules for using and changing it in Nessie are in
[docs/standards/mobile-design-system.md](../../docs/standards/mobile-design-system.md).

## What is in the folder

| Path | What it is |
| --- | --- |
| `tokens/tokens.json` | spacing, radius, sizes, type roles, motion, elevation, the colour roles and the light and dark themes |
| `tokens/icons.json` | every icon name with its SF Symbol and its Material glyph |
| `scripts/generate.mjs` | writes the Swift and TypeScript token sources from the JSON |
| `ios/Sources/NessieUI/` | the SwiftUI components, by family |
| `ios/Sources/NessieUIGallery/` | the SwiftUI gallery pages and example screens |
| `ios/GalleryApp/` | an XcodeGen app that shows the gallery and writes the pictures |
| `src/` | the React Native components, by family |
| `src/gallery/` | the React Native gallery pages and example screens |
| `expo-gallery/` | an Expo app that shows the React Native gallery on Android |
| `catalogue/components.json` | every component: its name on each platform, where it is shown, whether it is approved |
| `scripts/check-catalogue.mjs` | fails when the libraries, the galleries and the catalogue disagree |

## Use it

Swift, in `Package.swift` or Xcode: add this folder as a local package and depend on `NessieUI`.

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

A host with its own colours builds a theme from CSS strings: `NessiePalette.applying(_:)` in Swift,
`applyPalette` in TypeScript. Every word a person reads is passed in already translated; the few
words components say themselves come from `NessieStrings`.

## See it

**iOS.** On a Mac with Xcode, XcodeGen and SwiftLint:

```sh
cd ios/GalleryApp && xcodegen generate && open NessieGalleryApp.xcodeproj   # run it on a simulator
ios/scripts/verify.sh                                                       # lint, tests, pictures
```

`verify.sh` writes `ios/.artifacts/snapshots/<page id>-<light|dark>.png`, one for every gallery
page in both themes. Through Builderella it is the `ios` recipe:
`bella submit -C packages/mobile-ui --project nessie --lan-only ios`, and the pictures are the
job's artifacts. The run takes the gallery off the simulator and shuts down a simulator it booted;
`NESSIE_UI_KEEP_APP=1` leaves the gallery installed for a walkthrough by hand.

**Android.** The gallery runs in Expo Go, so there is nothing to compile:

```sh
cd expo-gallery && npm install && npx expo start --android
```

It opens on the running emulator or a connected phone. The switch at the top changes the theme.
A link opens one page in one theme, which is how the pictures of a changed page are taken:
`exp://<host>:8081/--/<page id>?scheme=dark`, for example `/--/example-list?scheme=dark`.

## Change it

1. Tokens or icons: edit the JSON, then `node scripts/generate.mjs --write`.
2. A component: write it in `ios/Sources/NessieUI/<family>/` and in `src/<family>/`, add a
   specimen to the same gallery page on both sides, and add it to `catalogue/components.json` as
   `"status": "proposed"`.
3. Check: `node scripts/generate.mjs && node scripts/check-catalogue.mjs` (in Nessie,
   `pnpm lint:mobile-ui`). The Builderella recipes in this folder do the rest: `rn` adds
   TypeScript and the unit tests, `ios` adds SwiftLint, the Swift tests and the pictures, and
   `android-bundle` bundles the Android gallery. In Nessie, the root recipe `mobile-ui` runs
   ESLint, the typecheck and the tests inside the workspace.
4. Show the pictures to the developer. Only they set a component to `"approved"`.
