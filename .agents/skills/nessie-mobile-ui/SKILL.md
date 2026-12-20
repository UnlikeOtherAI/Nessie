---
name: nessie-mobile-ui
description: >-
  Nessie mobile design system (packages/mobile-ui): the NessieUI Swift package
  for iOS, the works.nessie.ui Jetpack Compose module for native Android and
  the @nessie/mobile-ui React Native package for React Native Android screens,
  their shared tokens and icons, the component catalogue, the galleries and
  example screens, and how a new component gets the developer's approval. Use
  before adding or changing any native iOS or Android screen or component.
---

# Nessie Mobile Design System

Read [mobile design system](../../../docs/standards/mobile-design-system.md) first. It holds the four rules, the table of example screens, and how lists page.

## Before you write a native screen

1. Find the example closest to the screen in the standard's table and read it on the platform you are building: `packages/mobile-ui/ios/Sources/NessieUIGallery/Examples/` (SwiftUI), the `*Examples.kt` files in `packages/mobile-ui/android/nessie-ui-gallery/src/main/kotlin/works/nessie/ui/gallery/` (Compose) or `packages/mobile-ui/src/gallery/examples/` (React Native). The comment at the top of each example says how it is put together.
2. Look up every part you need in `packages/mobile-ui/catalogue/components.json`. Each entry gives the name in SwiftUI, Compose and React Native, a line on what it is for, the gallery page that shows it and the examples that use it. Read the specimen on that page for the exact call.
3. Build the screen from those components only. No colour, font size, spacing or radius is written in a screen; a status is a tone; every visible word is passed in translated.
4. The same screen on the other platform uses the same components and the same structure. A new native Android screen is Compose; React Native is for the Android screens that have not been converted yet.

## When nothing fits

Stop and ask the developer before writing a new component or a one-off view. Say what the screen needs, what you tried from the library and why it falls short, and what you propose. The developer chooses: compose it from existing parts, keep it local to the screen, or add it to the library. Do not add a component "for later".

## Adding or changing a component (after the developer agrees)

- Write it for **both** platforms in the same change, and Android in both of its halves: `ios/Sources/NessieUI/<family>/` (SwiftUI), `android/nessie-ui/src/main/kotlin/works/nessie/ui/` (Compose) and `src/<family>/` (React Native), with the same name, variants and states. A SwiftUI modifier pairs with a Compose and a React Native component of the same name (`nessieSheet` and `NessieSheet`).
- New measurements and colours go into `tokens/tokens.json`, new icons into `tokens/icons.json` (one name, an SF Symbol, a Material glyph and its codepoint). Run `pnpm --filter @nessie/mobile-ui generate` and commit the generated files.
- Add a labelled specimen to the same gallery page in each half, and use the component in an example screen when it changes how a screen is built.
- Add or update the entry in `catalogue/components.json` with `"status": "proposed"`. Only the developer sets `"approved"`.
- Take the gallery pictures on both platforms in light and dark (the package [README](../../../packages/mobile-ui/README.md) says how) and embed them in the pull request, so the developer approves from what they see.
- Keep files under the 500-line cap and Swift and Kotlin lines under 120 characters; the package has its own strict `.swiftlint.yml`, and the Compose half compiles with warnings as errors.

## Checks

- `pnpm lint:mobile-ui`: generated sources are current; every component exists in SwiftUI, Compose and React Native and is in the catalogue; each is shown where the catalogue says; the three galleries have the same pages; the icons the app's bars use are in the vocabulary.
- From the repository root, through Bella: `mobile-ui` (ESLint with the repository's rules, the workspace typecheck and the unit tests of the React Native half).
- From `packages/mobile-ui`, through Bella: `ios` (SwiftLint, Swift unit tests on a simulator, a picture of every gallery page in both themes; a Mac), `compose` (Kotlin unit tests, the Compose half and its gallery compiled with warnings as errors, the gallery app as the job's artifact; any machine with an Android SDK and a JDK), `rn` (the React Native half with nothing but its own folder: generated sources, catalogue, TypeScript, unit tests) and `android-bundle` (the React Native gallery bundled with Metro). They carry only this folder, so they start fast.
- TypeScript lines stay under 120 characters, like the rest of the repository.

## What the library does not cover

Code editors, drag-and-drop boards, the terminal, the workflow canvas and spreadsheets keep their existing renderer or stay web pages. Raise a gap with the developer. For formatted messages, documents, email editing, trend charts and calendar lanes, see the proposed components and examples in the catalogue.

Check existing SwiftUI, Compose and React Native screens for shared components before changing their presentation. Keep authentication, routing and file access in the host.
