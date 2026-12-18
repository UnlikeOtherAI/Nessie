# Mobile design system

Native screens on iPhone, iPad and Android are built from one library, `packages/mobile-ui`. It
has the same components on both platforms, drawn from one set of tokens:

- **iOS:** the Swift package `NessieUI` (SwiftUI, iOS 17).
- **Android:** the React Native package `@nessie/mobile-ui`, because the Android screens in
  `mobile/modules/nessie-chat/android-ui` are React Native. It also draws React Native chrome on iOS.

The library is standalone. It imports nothing from Nessie, holds no product words, and can be used
by another app as it is.

## The four rules

1. **Look in the library first.** Before you add or change anything a person sees in a native
   screen, read the [catalogue](../../packages/mobile-ui/catalogue/components.json) and the example
   screen closest to what you are building. Build the screen from library components and copy the
   example's structure. A screen holds no colour, font size, spacing or radius of its own.
2. **If nothing fits, ask the developer.** Say what the screen needs, which components you tried
   and why they fall short, and what you propose. The developer decides between three outcomes:
   compose it from what exists, keep a one-off view inside that screen, or add a component to the
   library. The library does not grow because something might be useful later.
3. **Both platforms, in the same change.** A component added or changed for iOS is added or changed
   for Android too, and the other way round: the same name, the same variants and states, a
   specimen on the same gallery page, one catalogue entry. `pnpm lint:mobile-ui` fails otherwise.
4. **The developer approves from pictures.** A new or changed component enters the catalogue as
   `"status": "proposed"`. Its pull request shows the gallery pictures of it on both platforms,
   light and dark. Only the developer changes it to `"approved"`. A screen that needs a proposed
   component waits for that approval, or ships in the same pull request as the component.

## Where things are

| What | Where |
| --- | --- |
| Tokens and icon vocabulary | `packages/mobile-ui/tokens/tokens.json`, `tokens/icons.json` |
| SwiftUI components | `packages/mobile-ui/ios/Sources/NessieUI/<family>/` |
| React Native components | `packages/mobile-ui/src/<family>/` |
| Catalogue: every component, where it is shown, its status | `packages/mobile-ui/catalogue/components.json` |
| SwiftUI gallery and examples | `packages/mobile-ui/ios/Sources/NessieUIGallery/` |
| React Native gallery and examples | `packages/mobile-ui/src/gallery/` |
| How to run the galleries and take the pictures | [`packages/mobile-ui/README.md`](../../packages/mobile-ui/README.md) |

Families: foundations, actions, marks, inputs, lists, containers, states, screens, conversation.

## Which example to copy

Each example is a whole screen built only from the library, with a comment at its top that says
how it is put together. They have the same ids on both platforms.

| You are building | Example | It shows |
| --- | --- | --- |
| A list of things a person opens | `example-list` | search, filter chips, rows, swipe actions, Load more, pull to refresh, the floating add button |
| What a web page shows as a table | `example-table` | data rows, a segmented filter, Previous and Next |
| One thing and what you can do with it | `example-detail` | page header, status, notice, facts, history, the bottom bar, the More menu |
| Making something new | `example-form` | labelled fields, validation under the field, one primary action |
| Changing saved settings | `example-settings` | grouped rows that save as they change, the saved line, a confirmed destructive action |
| A channel, a thread, a chat | `example-conversation` | transcript, Earlier messages, dividers, sending and failed messages, the composer |
| The front page of a section | `example-dashboard` | stat tiles, a card for work in progress, a short list that links out |
| One step of a setup | `example-setup` | progress, one decision, the step list, Continue and Back |
| Anything that opens over a screen | `example-overlays` | sheet, select sheet, confirm, actions, toast |

SwiftUI examples are in `ios/Sources/NessieUIGallery/Examples/`, React Native ones in
`src/gallery/examples/`.

## How lists page

Three patterns, and a screen picks one:

- **Load more.** A list that grows: the last row is `NessieLoadMore`, and a person presses it for the
  next page. Nothing loads by scrolling. A conversation uses the same row at the top, titled
  “Earlier messages”.
- **Pager.** Records read one page at a time, as a table is on the web: `NessiePager` under the
  rows, with “Page 2 of 7” when the count is known.
- **Pull to refresh** reloads the first page. `NessieScreen` and `NessieList` take the handler.

While the first page loads, `NessieLoadState` shows a skeleton, then the failure with its retry, or
the content. An empty list is `NessieEmptyState`, and it is never shown for a read that is still on
its way.

## Using it

Wrap the tree once in the theme, with the host's translated words:

```swift
ContentView().nessieTheme(theme).environment(\.nessieStrings, strings)
```

```tsx
<NessieThemeProvider theme={theme} strings={strings}>{children}</NessieThemeProvider>
```

- A theme has three scopes, `content`, `navigation` and `bar`, each a palette of colour roles. The
  built-in light and dark themes are for previews; an app passes its own colours as CSS strings.
- Components speak a status through a tone (`neutral`, `accent`, `info`, `success`, `warning`,
  `danger`). A screen never picks the colour.
- Every word a person reads is passed in, already translated. The few words components say by
  themselves (“Try again”, “Load more”, “Page 2 of 7”) come from `NessieStrings`, which the host
  sets once in the app's language.
- SwiftUI modifiers and React Native components pair up by name: `nessieBottomBar` and
  `NessieBottomBar`, `nessieSheet` and `NessieSheet`, `nessieToast` and the `toast` of
  `NessieScreen`. The catalogue lists each pair.

## Changing the library

- **Tokens and icons:** edit the JSON, run `pnpm --filter @nessie/mobile-ui generate`, and commit
  the generated Swift and TypeScript with it. Generated files are never edited by hand.
- **A component:** follow the four rules. Write both platforms, add the specimen to the same
  gallery page on each, add or update the catalogue entry as `proposed`, and take the pictures.
- **Checks:** `pnpm lint:mobile-ui` (generated sources are current; the catalogue, both libraries
  and both galleries agree; the icons the app's bars use are in the vocabulary). Through Bella,
  from the repository root, `mobile-ui` runs ESLint, the workspace typecheck and the unit tests of
  the React Native half. From `packages/mobile-ui`, `ios` runs SwiftLint, the Swift unit tests on
  a simulator and writes a picture of every gallery page in both themes, `rn` checks the library
  with nothing but its own folder, and `android-bundle` bundles the Android gallery.

## What is not in it

Charts, rich-text and code editors, boards with drag and drop, calendar timelines, the terminal,
the workflow canvas and spreadsheets are not components of this library. A screen that needs one
keeps its existing renderer or stays a web page, and the gap goes to the developer under rule 2.

The app's existing native screens (`mobile/modules/nessie-chat/ios` and `android-ui`) were written
before the library and do not use it yet. New native screens use it from the start; moving an
existing screen onto it is its own change, one screen at a time.
