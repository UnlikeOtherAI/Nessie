---
name: nessie-mobile-ui
description: >-
  Nessie mobile design system (packages/mobile-ui): the NessieUI Swift package
  for iOS, the works.nessie.ui Jetpack Compose module for native Android and
  the @nessie/mobile-ui React Native package for the few React Native screens,
  their shared tokens and icons, the component catalogue, the galleries and
  example screens, and how a new component gets the developer's approval. Use
  before adding or changing any native iOS or Android screen or component.
---

# Nessie Mobile Design System

Read [mobile design system](../../../docs/standards/mobile-design-system.md) first. It holds the four rules, the table of example screens, and how lists page.

## Before you write a native screen

1. **Always use the design system.** Every UI change on iOS and Android must use `packages/mobile-ui` to keep the product consistent. Bypassing it is forbidden except under extreme, justified circumstances explicitly approved by the developer.
2. Open the [screenshot catalogue](../../../docs/design-system/mobile-ui/index.html) and find the example closest to the screen in the standard's table (`packages/mobile-ui/ios/Sources/NessieUIGallery/Examples/` for SwiftUI, `*Examples.kt` in `packages/mobile-ui/android/nessie-ui-gallery/src/main/kotlin/works/nessie/ui/gallery/` for Compose, or `packages/mobile-ui/src/gallery/examples/` for React Native). The comment at the top of each example says how it is put together.
3. Look up every part you need in `packages/mobile-ui/catalogue/components.json`. Each entry gives the name in SwiftUI, Compose and React Native, a line on what it is for, the gallery page that shows it and the examples that use it. Read the specimen on that page for the exact call.
4. Build the screen from those components only. No colour, font size, spacing or radius is written in a screen; a status is a tone; every visible word is passed in translated.
5. The same screen on the other platform uses the same components and the same structure. An Android screen is Compose; React Native is only for the sign-in screens and notices both apps share.

## Screens of Nessie Family

The family app is drawn with its own library, `packages/family-ui` ([README](../../../packages/family-ui/README.md), [the family look](../../../docs/standards/family-shell.md)), in SwiftUI, Compose and React for the web. Look there first for a family screen, and take sheets, menus, form fields and dates from `packages/mobile-ui`, which its `NessieLook` dresses. The same rules hold: tokens only, every platform in the same change, a new component `proposed` in `packages/family-ui/catalogue/components.json` until the developer approves it. Check with `pnpm lint:family-ui`.

## When nothing fits

Stop and ask the developer before writing a new component or a one-off view. Say what the screen needs, what you tried from the library and why it falls short, and what you propose. The developer chooses: compose it from existing parts, keep it local to the screen, or add it to the library. Do not add a component "for later".

## Adding or changing a component (after the developer agrees)

- Write it for **both** platforms in the same change, and Android in both of its halves: `ios/Sources/NessieUI/<family>/` (SwiftUI), `android/nessie-ui/src/main/kotlin/works/nessie/ui/` (Compose) and `src/<family>/` (React Native), with the same name, variants and states. A SwiftUI modifier pairs with a Compose and a React Native component of the same name (`nessieSheet` and `NessieSheet`).
- New measurements and colours go into `tokens/tokens.json`, new icons into `tokens/icons.json` (one name, an SF Symbol, a Material glyph and its codepoint). Run `pnpm --filter @nessie/mobile-ui generate` and commit the generated files.
- Add a labelled specimen to the same gallery page in each half, and use the component in an example screen when it changes how a screen is built.
- Add or update the entry in `catalogue/components.json` with `"status": "proposed"`. A second public name one platform needs for the same component goes in the entry's `parts`. Only the developer sets `"approved"`.
- Take the phone and tablet gallery pictures on both platforms in light and dark (the package [README](../../../packages/mobile-ui/README.md) says how), regenerate the tracked HTML catalogue with `pnpm mobile-ui:catalogue`, and embed significant changes in the pull request so the developer approves from what they see.
- Keep files under the 500-line cap and Swift and Kotlin lines under 120 characters; the package has its own strict `.swiftlint.yml`, and the Compose half compiles with warnings as errors.

## Checks

- `pnpm lint:swift-loaders`: an iOS view that loads what it shows draws `LoadStandIn()` until it has something. SwiftUI never starts `.task` on a `Group` without content, and the part would stay missing without an error.
- `pnpm lint:mobile-ui`: generated sources are current; every component exists in SwiftUI, Compose and React Native and is in the catalogue; each is shown where the catalogue says; the three galleries have the same pages; `docs/design-system/mobile-ui/` matches current component sources and screenshots; the icons the app's bars use are in the vocabulary.
- From the repository root, through Bella: `mobile-ui` (ESLint with the repository's rules, the workspace typecheck and the unit tests of the React Native half).
- From `packages/mobile-ui`, through Bella: `ios` (SwiftLint, Swift unit tests on a simulator, a picture of every gallery page in both themes; a Mac), `compose` (Kotlin unit tests, the Compose half and its gallery compiled with warnings as errors, the gallery app as the job's artifact; any machine with an Android SDK and a JDK), `rn` (the React Native half with nothing but its own folder: generated sources, catalogue, TypeScript, unit tests) and `android-bundle` (the React Native gallery bundled with Metro). They carry only this folder, so they start fast.
- TypeScript lines stay under 120 characters, like the rest of the repository.

## What the library does not cover

Code editors, drag-and-drop boards and the terminal keep the native renderers they have; none is a web page. Raise a gap with the developer. For formatted messages, documents, email editing, charts, arranged tiles, calendar lanes, workflow diagrams and spreadsheets, see the proposed components and examples in the catalogue.

Check existing SwiftUI, Compose and React Native screens for shared components before changing their presentation. Keep authentication, routing and file access in the host.
