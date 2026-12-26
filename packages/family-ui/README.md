# Nessie Family design system

The one library the family app is drawn with: React on the web, SwiftUI on iPhone and iPad, Jetpack
Compose on Android. White or near-black pages, one blue for what can be done, a colour for each
person and nothing else that is coloured. Three people look at it: a grown-up, a child of 8 to 12
and a younger one, who get the same parts larger.

Open the [gallery](../../docs/design-system/family-ui/index.html) in a browser to see every
component and its name on each platform.

| Part | Where |
| --- | --- |
| Colours, sizes, type, the three views | `tokens/tokens.json` |
| Web | `src/`, imported as `@nessie/family-ui` |
| SwiftUI | `ios/Sources/NessieFamilyUI`, pod `NessieFamilyUI` |
| Compose | `android/nessie-family-ui`, package `works.nessie.family.ui` |
| Every component and its status | `catalogue/components.json` |
| What the gallery draws | `gallery/specimens.tsx` |

It stands on `packages/mobile-ui`: sheets, menus, form fields and dates are that library's, drawn with
the family's `NessieLook`. The hour grid's sums (`hours.ts`, `Hours.swift`, `Hours.kt`) answer the same
cases in `tests/hours.json` on all three platforms.

## Changing it

1. Change a token in `tokens/tokens.json`, then `pnpm --filter @nessie/family-ui generate`. Never
   write a colour or a size in a component or a screen.
2. Change a component on all three platforms together. If one platform draws it another way, the
   catalogue entry says how.
3. List a new component in `catalogue/components.json` as `proposed`. Only the developer approves it.
4. Run `pnpm family-ui:gallery`, then `pnpm lint:family-ui`.

`pnpm --filter @nessie/family-ui test` checks the contrast of every pair of colours and the hour grid.
The Kotlin half compiles and runs its test from `android/` with `packages/mobile-ui`'s Gradle wrapper.
