# Mobile design system

Native screens on iPhone, iPad and Android are built from one library, `packages/mobile-ui`. It
has the same components in three halves, drawn from one set of tokens:

- **iOS:** the Swift package `NessieUI` (SwiftUI, iOS 17).
- **Android:** the Gradle module `works.nessie.ui` (Kotlin, Jetpack Compose).
- **React Native:** the package `@nessie/mobile-ui`, for the few screens both apps share in
  `mobile/src/core`: signing in, making a team, and notices.

No screen of the apps is a web page. `pnpm lint:no-web-engine` (`scripts/lint-no-web-engine.mjs`) fails when a
web view, its library or an import of a web engine appears in the apps or in this library. Kelpie, the browser that
agents drive, is the one exception.

The library is standalone. It imports nothing from Nessie, holds no product words, and can be used
by another app as it is.

## The four rules

1. **Always use the design system — no exceptions without extreme cause.** Every UI change on iOS
   and Android **must** use `packages/mobile-ui` to keep the app consistent. Read the
   [screenshot catalogue](../design-system/mobile-ui/index.html), the
   [JSON catalogue](../../packages/mobile-ui/catalogue/components.json), and the example screen
   closest to what you are building. Build the screen only from library components and copy the
   example's structure. A screen holds no colour, font size, spacing or radius of its own.
   Bypassing the design system is forbidden unless extreme, justified circumstances apply (for
   example, an explicitly excluded specialist canvas or editor) and the developer explicitly
   approves the exception.
2. **If nothing fits, ask the developer.** Say what the screen needs, which components you tried
   and why they fall short, and what you propose. The developer decides between three outcomes:
   compose it from what exists, keep a one-off view inside that screen, or add a component to the
   library. The library does not grow because something might be useful later.
3. **Both platforms, in the same change.** A component added or changed for iOS is added or changed
   for Android too, in Compose and in React Native, and the other way round: the same name, the
   same variants and states, a specimen on the same gallery page, one catalogue entry.
   `pnpm lint:mobile-ui` fails otherwise.
4. **Every change is tracked and approved from screenshots.** A new or changed component enters the
   catalogue as `"status": "proposed"`. Update the always-up-to-date HTML screenshot catalogue
   (`docs/design-system/mobile-ui/index.html`) with `pnpm mobile-ui:catalogue`, capturing phone and
   tablet views in light and dark on iOS and Android — including complex uses and interactions such
   as chat actions and open overlays. Every source change is tracked in
   `docs/design-system/mobile-ui/catalogue-data.json` so the developer can review and approve from
   the catalogue. Only the developer changes `"status"` to `"approved"`. A screen that needs a
   proposed component waits for that approval, or ships in the same pull request as the component.

## Where things are

| What | Where |
| --- | --- |
| Tokens and icon vocabulary | `packages/mobile-ui/tokens/tokens.json`, `tokens/icons.json` |
| SwiftUI components | `packages/mobile-ui/ios/Sources/NessieUI/<family>/` |
| Compose components | `packages/mobile-ui/android/nessie-ui/src/main/kotlin/works/nessie/ui/` |
| React Native components | `packages/mobile-ui/src/<family>/` |
| Catalogue: every component, where it is shown, its status | `packages/mobile-ui/catalogue/components.json` |
| Always-up-to-date HTML screenshot catalogue & change history | [`docs/design-system/mobile-ui/index.html`](../design-system/mobile-ui/index.html) |
| SwiftUI gallery and examples | `packages/mobile-ui/ios/Sources/NessieUIGallery/` |
| Compose gallery and examples | `packages/mobile-ui/android/nessie-ui-gallery/` |
| React Native gallery and examples | `packages/mobile-ui/src/gallery/` |
| Nessie Family's own components (SwiftUI, Compose, web) | [`packages/family-ui`](../../packages/family-ui/README.md), checked by `pnpm lint:family-ui` |
| How to run the galleries and take the pictures | [`packages/mobile-ui/README.md`](../../packages/mobile-ui/README.md) |

Families: foundations, actions, marks, inputs, lists, containers, states, screens, conversation.

## Which example to copy

Each example is a whole screen built only from the library, with a comment at its top that says
how it is put together. They have the same ids in all three halves.

| You are building | Example | It shows |
| --- | --- | --- |
| A list of things a person opens | `example-list` | search, filter chips, rows, swipe actions, Load more, pull to refresh, the floating add button |
| What a web page shows as a table | `example-table` | data rows, a segmented filter, Previous and Next |
| One thing and what you can do with it | `example-detail` | page header, status, notice, facts, history, the bottom bar, the More menu |
| Making something new | `example-form` | labelled fields, validation under the field, one primary action |
| Changing saved settings | `example-settings` | grouped rows that save as they change, the saved line, a confirmed destructive action |
| A channel, a thread, a chat | `example-conversation` | transcript, Earlier messages, dividers, sending and failed messages, the composer |
| Chat actions, threads and conversation list | `example-chat-actions` | conversation rows, message actions, reactions, reply summary, highlighted attachment, failed/retry, staged composer |
| Connect steps in a workflow | `example-workflow` | editable graph, labelled outcomes, alternative step list |
| The front page of a section | `example-dashboard` | stat tiles, a card for work in progress, a short list that links out |
| One step of a setup | `example-setup` | progress, one decision, the step list, Continue and Back |
| Anything that opens over a screen | `example-overlays` | sheet, select sheet, confirm, actions, toast |
| Open sheets, pickers and attachment previews | `example-overlay-states` | open form sheet, open searchable select sheet, paginated attachment preview, toast |

SwiftUI examples are in `ios/Sources/NessieUIGallery/Examples/`, Compose ones in
`android/nessie-ui-gallery/src/main/kotlin/works/nessie/ui/gallery/` (the `*Examples.kt` files) and
React Native ones in `src/gallery/examples/`.

Use `NessieRichText` in the message row’s content slot for formatted text. Pass styled runs and
validated link destinations from the host. Compose and React Native dispatch links to the host’s
callback. SwiftUI uses the `openURL` environment and also accepts an attributed string.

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

```kotlin
NessieTheme(theme = theme, strings = strings) { content() }
```

```tsx
<NessieThemeProvider theme={theme} strings={strings}>{children}</NessieThemeProvider>
```

- A theme has three scopes, `content`, `navigation` and `bar`, each a palette of colour roles. The
  built-in light and dark themes are for previews; an app passes its own colours as CSS strings.
- A person can choose a text size of their own, on top of the device's. Compose and React Native take it
  as `textScale` (1 follows the device alone). SwiftUI takes it from `dynamicTypeSize` in the environment,
  which UIKit does not see: a `UITextView` inside a screen is told it with `traitOverrides`, and a
  `UIFont` is made `compatibleWith` it.
- Components speak a status through a tone (`neutral`, `accent`, `info`, `success`, `warning`,
  `danger`). A screen never picks the colour.
- Every word a person reads is passed in, already translated. The few words components say by
  themselves (“Try again”, “Load more”, “Page 2 of 7”) come from `NessieStrings`, which the host
  sets once in the app's language.
- SwiftUI modifiers pair up by name with Compose and React Native components: `nessieBottomBar`
  and `NessieBottomBar`, `nessieSheet` and `NessieSheet`, `nessieToast` and the `toast` of
  `NessieScreen`. The catalogue lists each name on each platform.
- In Compose, a variant is an enum (`NessieButtonVariant.Primary`), a callback is `onClick` or
  `onChange`, and a dialog or sheet is shown while its `isPresented` is true (`NessieConfirm`,
  `NessieSheet`, `NessieActions`).

## Changing the library

- **Tokens and icons:** edit the JSON, run `pnpm --filter @nessie/mobile-ui generate`, and commit
  the generated Swift, Kotlin and TypeScript with it. Generated files are never edited by hand.
- **A component:** follow the four rules. Write SwiftUI, Compose and React Native, add the specimen
  to the same gallery page in each, add or update the catalogue entry as `proposed`, and take the
  pictures.
- **Words:** `node scripts/lint-native-words.mjs` (part of `pnpm lint`) finds every text key a Swift or
  Kotlin screen asks for that its catalogue lacks. Such a key compiles, and the screen then shows the key.
- **Checks:** `pnpm lint:mobile-ui` (generated sources are current; the catalogue, the three
  libraries and the three galleries agree; the tracked HTML screenshot catalogue under
  `docs/design-system/mobile-ui/` matches the current component sources; the icons the app's bars
  use are in the vocabulary). Run `pnpm mobile-ui:catalogue` after any component or screenshot
  update to regenerate `docs/design-system/mobile-ui/index.html` and track the change.
  Through Bella, from the repository root, `mobile-ui` runs ESLint, the workspace typecheck and
  the unit tests of the React Native half. From `packages/mobile-ui`, `ios` runs SwiftLint, the
  Swift unit tests on a simulator and writes phone and tablet pictures of every gallery page in
  both themes, `compose` runs the Kotlin unit tests, compiles the Compose half with warnings as
  errors and builds the gallery app, `rn` checks the React Native half with nothing but its own
  folder, and `android-bundle` bundles the React Native gallery.

## Documents, editing and time-based data

Use the proposed `NessieRichText` on Foundations for labelled inline links. The host validates
destinations and opens them. The Inputs gallery shows `NessieRichTextEditor` working with
Markdown selections. Keep the original draft, merge fields and media in the owning form.

For a page that is one letter, use the proposed `NessieInlineField` rows, then
`NessieRichTextEditor` in its `page` style, and `NessieRichTextBar` above the keyboard while
the editor has the focus: a bottom `safeAreaInset` in SwiftUI, `floating` in Compose, `bottomBar`
in React Native. The editor grows with its text, so the page is the only thing that
scrolls. `NessieTopBar` takes the page's main action as `primary`, drawn last on the trailing
side. The iOS app's stack colours one navigation bar for every screen and sets
`nessieHostDressesBar`, so `nessieTopBar` adds only the title and the buttons there.

Where the text is not stored as Markdown, use the proposed `NessieStyledTextArea` with a
`NessieFormatBar` above it. The host keeps the text in its own form: it gets every change as the
characters replaced and the text that took their place, applies it, and says where the caret then
stands. Document editing works this way, so a save changes only what a person touched. The buttons
show the formats of the words selected, or of the caret. Formatting buttons elsewhere are the same bar.

Two versions of a text are shown as one with the proposed `NessieTextDiff`, never as two whole texts
to compare by eye. Removed words have a minus sign and are struck through, added words have a plus
sign and are underlined, so the difference does not depend on colour. The host compares the texts and
passes the words for the marks. Document version history, an Outbox message somebody else changed and
the changes to a published agent text use it.

Where something hangs on a passage of a text a person reads, use the proposed `NessieAnnotatedText`.
A tap on a marked passage opens what hangs on it, and selected words offer one action. A screen
reader has the marks and the action, for the whole line, among the actions of the text. Notes in a
document work this way. `DocsPassages` finds the words of a note again by the rules of
`packages/schemas/src/kb-anchor.ts`, so a passage that changed or vanished behaves as on the web.

The Screens gallery and the overlay example show `NessieAttachmentPreview`. The host reads the
authorized file and supplies the current image or PDF page. Keep Save and Share separate from
preview.

Sound and video play in the proposed `NessieMediaPlayer` on the Containers page: play, position, length,
scrubbing, speed, sound and, for a video, full screen. It draws a `NessieMediaState` and answers with a
`NessieMediaAction`. The host owns the player (`AVPlayer`, Android's `MediaPlayer`), the authorised
download, the words in `NessieMediaLabels` and the rule that one recording plays at a time. Pass the player
only once it is ready. React Native has no player, so its half takes the host's own `picture`.

The proposed calendar grid, charts and arrange grid live on the Lists gallery page. Calendar lanes
share an elapsed-time scale and expose labelled events alongside an agenda.

Draw data only with `NessieSeriesChart` (lines, areas, columns), `NessieBarRows` (horizontal bars),
`NessieDonutChart`, `NessieGauge`, `NessieScatterChart` and `NessieSparkline`. A series takes its
colour from `NessieChartTone`: its place among twelve series tones, a status, or the folded rest.
Colour is never the only carrier: series are named in a legend and every value can be read as text.
`NessieBarRows` and the donut legend write values out; in the others each place is an element for
VoiceOver and TalkBack and a press reads it. The host formats values and supplies category names.
The React Native charts draw with plain views, so a smooth curve is straight there.

`NessieArrangeGrid` moves and resizes tiles by drag and, for every change, from each tile's menu and
accessibility actions. The host supplies one layout per width, saves what `onChange` returns and owns
the words in `NessieArrangeLabels`. A one-column layout changes only order and height.

## Workflow diagrams

Use the proposed `NessieWorkflowCanvas` for both read-only diagrams and editable workflows.
The Lists gallery shows a diagram. The workflow example pairs the editor with a step list.
Keep configuration, validation and save state in the host. Pass only display labels, stable IDs,
positions and links. Provide a way to select steps and choose destinations without dragging.
Both halves of a destination's input dot accept drops. Leave room for all initial output rows when
placing a step. Expression, source and JSON editors use the standard fields with automatic
capitalisation and spelling correction disabled. Set `verbatim` on the Admin field. In other hosts
use SwiftUI's input modifiers, Compose `keyboardOptions` or React Native `autoCapitalize` and `autoCorrect`.

A picture nobody placed by hand is a `NessieDiagram`: nodes, links and groups with no positions. Give it to
the same canvas, which lays it out in layers and draws it. The `fitted` style fits the width of a message or
card and opens larger; the `explorable` style pans and zooms in a sheet. Always offer the same content as a list
beside it, and show the list first when a screen reader is on. In conversations, team diagrams and Mermaid
flowcharts are drawn. Every other Mermaid kind stays as source code, as on the web.

## Marks and pickers

- **Provider and stage marks.** `NessieBrandMark` draws a provider's own mark by name and
  `NessieStageMark` a lifecycle stage's face or icon in the stage's colour. The paths live in
  `tokens/marks.json`, so no screen loads a picture from the network or substitutes a generic icon.
  A list row takes either as its leading element.
- **A stage under a row.** `NessieListRow` takes a `stageTag` (name and stage) where the web puts a
  stage pill on a row. A choice whose options have marks opens a sheet of rows, since a system
  picker cannot draw them.
- **People's colours** are `NessiePersonTone`, never a status tone.
- **Colours.** `NessieColorPicker` is the one colour control: swatches, hue, saturation, lightness
  and a hex value, the same on iOS and Android.
- **Choices that cannot be taken** stay on screen. Give `NessieChoiceRow` a `lockedReason`, or
  disable it, rather than hiding it. A font choice draws its name in that font.
- **Choosing a picture** uses `NessiePictureGrid`, not a list of file names.

## Emails made of blocks

Use the proposed `NessieEmailCanvas` to preview or edit an email, at a phone's or a desktop's width.
It is always light, left to right and in its own text size, as the sent email is. The host reduces its
document to a `NessieEmailPage` and owns the document: with a `NessieEmailEditor` the canvas reports
what a person selected, typed, added or moved, and draws what the host makes of it. Give each block
`actions` for everything a drag does. Fetch the pictures named in `page.sources` and pass them by those
names; a missing one is a grey frame.

`NessieEmailThumbnail` is the same drawing made small for a list or a chooser, kept in memory by its
`key`. Change the key when the email changes, pass the page only when its pictures are there, and ask
whether a drawing is kept before reading an email for it. The React Native half draws it live and moves
blocks through actions, without dragging.

## Spreadsheets

Use the proposed `NessieSheetGrid` with `NessieFormulaLine` above it. The grid knows nothing about
formulas: the host gives it the sizes of the rows and columns, asks for the look and value of one
cell at a time, and fetches the blocks `onShow` says are on the screen. It draws only those, so a
sheet of ten thousand rows costs what a sheet of thirty does. List only the sizes that differ from
the standard one. A size of 0 hides a row or a column.

- A tap selects, a second tap asks to edit, the round handles stretch the selection, a heading
  selects its row or column, and a selected column shows a grip for its width. Leave out `onEdit`
  and `onResize` for someone who may only read.
- Commands for the selection belong in a small `NessieBottomBar` and in menus, never in a strip of
  icons over the grid.
- Mark what a person typed and the server has not calculated yet with `isPending`, and replace it
  with the answer. Say under the formula line why something was refused.
- Column A is on the left in every language, as it is in the file. The formula line follows the
  reading direction.
- A look says only what differs from the plain one. Text without a colour of its own follows the
  theme, and on a fill it takes whichever ink can be read there.
- VoiceOver and TalkBack get each heading and cell on the screen, with actions that stretch the
  selection and change a column's width.
- Cells are smaller than a touch target, as in every spreadsheet. The handles and the column grip
  have full-size targets around them.

A table of records is the same grid with `records` (`NessieSheetRecords`), never a second grid:

- Columns have a name, the icon of what they hold and the way they are sorted. A tap on a heading asks the host for
  that column's menu. Every column's edge can be dragged, within `widths`.
- With `onTick` each row number has a box, and the corner one for all of them. Leave it out for someone who can do
  nothing with ticked rows. `footings` add a line of totals that stays at the bottom.
- Values can be a `choice` (a small label), a `check` (a box the first tap changes) or a `link`. Text is cut with an
  ellipsis at the edge of its own cell.
- `editor` (`NessieSheetEditor`) lays a field of the library over one cell and says under it why a value was
  refused. The host owns the draft and closes the field. It works in a spreadsheet too.
- The app's team tables use it: `TableGrid` in both apps.

## Drawings from a file

`NessieVectorImage` draws an SVG file without a web view, a script or a network request. Read the bytes into a
`NessieVectorDocument` away from the main thread and pass that. The reader follows shapes, paths, groups,
transforms, gradients, text, clips, markers, references, plain CSS rules and pictures inside the file. It leaves
out filters, masks, patterns, repeating gradients, text on a path and linked files, and then `isComplete` is
false: say so next to the drawing and offer Share. A file with an entity declaration is refused. The React Native
half draws straight stretches, curves, flat colour and plain text only. Portraits keep their own stricter rules.

## Pages made elsewhere

`NessieDrawnPage` draws a page somebody else designed, a wireframe or an HTML file, without a web view. It takes a
`NessieDrawnDocument`: boxes that already know their colours, measures and layout, in the shape of
`packages/mobile-ui/src/containers/drawnPage.ts`. `fitted` fits the column of a screen; `explorable` pans and zooms.
A page keeps its own colours in light and dark. Give it the pictures the host could read, by the document's own
keys, and act on the name that `onAction` returns. `reach` scrolls the screen around a fitted page to one of its boxes.

In the app those documents come from `mobile/src/core/services/drawing`. The app's JavaScript reads the HTML and CSS,
or runs the wireframe engine, and answers one request at a time from `DrawingReader` in Swift and Kotlin. The rules:

- Nothing in a page runs and nothing outside its space is fetched. Scripts, frames and event attributes are dropped.
  A form is drawn and cannot be filled in. Stylesheets, drawings and pictures come from files of the same space, read
  with the person's own access. The stock pictures Nessie hosts come from the person's own server.
- A link leads to a place on the page or a file of the space. Any other link is plain words, as on the web.
- An element the reader does not know shows a labelled box, never nothing. The screen says that a page may look
  different in a browser and offers Share.
- An HTML file follows the reader's text size. A wireframe keeps the width and letters it was designed with.
- A rule in an `@layer` gives way to any rule outside one. Lengths in `cqi` go by the width of the nearest container.
  An inset shadow without blur is drawn as the line it makes. A link to a section shown by `:target` shows it.
- Left out: floats that words wrap around, scrolling boxes, radial and conic gradients, other inset shadows, masks,
  clip paths, `@container` rules, nested rules, hover states, web fonts, video, sound and icon fonts.
- A page that is being written is read from its live draft, one drawing at a time: text that arrives meanwhile waits,
  and only the newest is drawn (`DocsNewest`, `conflate`). A draft with nothing on it never replaces a page.

`DocsHTMLEdit` and `DocsHtmlEdit` hold the web's autosave, merge and conflict rules for the source of an HTML file.
Change them together with `html-session.ts`, `html-merge.ts` and `useHtmlAutosave.ts`.

## What is not in it

Code editors, boards with drag and drop and the terminal keep their existing renderer or stay on
the web. Raise gaps under rule 2.

New native screens use the shared SwiftUI and Compose components from the start.
