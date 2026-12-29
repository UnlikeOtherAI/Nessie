# Mobile design system

One standalone library (`packages/mobile-ui`; zero Nessie imports or product words) powers all native screens from shared tokens:

- **iOS:** Swift package `NessieUI` (SwiftUI, iOS 17)
- **Android:** Gradle module `works.nessie.ui` (Kotlin, Jetpack Compose)
- **React Native:** `@nessie/mobile-ui` (shared `mobile/src/core` screens only: sign-in, make team, notices)

No web views (`pnpm lint:no-web-engine` / `scripts/lint-no-web-engine.mjs` enforces); Kelpie (agent browser) is the sole exception.

## The four rules

1. **Always use the design system.** Read the [screenshot catalogue](../design-system/mobile-ui/index.html), [JSON catalogue](../../packages/mobile-ui/catalogue/components.json), and nearest example screen. Screens hold no custom colour, font size, spacing, or radius. Exceptions require extreme cause (e.g. specialist canvas/editor) + explicit developer approval.
2. **If nothing fits, ask the developer** (explain need, tried components, gap, proposal). Three outcomes: compose existing, one-off screen view, or add to library. Never grow speculatively.
3. **Both platforms in the same change:** iOS + Android (Compose & RN) — same name, variants, states, gallery specimen, single catalogue entry (`pnpm lint:mobile-ui` enforces).
4. **Track & approve from screenshots:** add/edit components as `"status": "proposed"`. Run `pnpm mobile-ui:catalogue` (captures iOS + Android phone/tablet, light/dark, incl. complex interactions/overlays) updating `docs/design-system/mobile-ui/index.html` and `catalogue-data.json`. Only the developer sets `"approved"`. Dependent screens wait for approval or ship in the same PR.

## Where things are

| What | Path |
| --- | --- |
| Tokens & icons | `packages/mobile-ui/tokens/tokens.json`, `tokens/icons.json` |
| SwiftUI / Compose / RN | `packages/mobile-ui/ios/Sources/NessieUI/<family>/`, `android/nessie-ui/src/main/kotlin/works/nessie/ui/`, `src/<family>/` |
| Catalogues | `packages/mobile-ui/catalogue/components.json`, [`docs/design-system/mobile-ui/index.html`](../design-system/mobile-ui/index.html) |
| Galleries & examples | `ios/Sources/NessieUIGallery/`, `android/nessie-ui-gallery/`, `src/gallery/` (examples: `Examples/`, `*Examples.kt`, `examples/`) |
| Nessie Family's own components (SwiftUI, Compose, web) | [`packages/family-ui`](../../packages/family-ui/README.md), checked by `pnpm lint:family-ui` |
| Setup & screenshots | [`packages/mobile-ui/README.md`](../../packages/mobile-ui/README.md) |

Families: `foundations`, `actions`, `marks`, `inputs`, `lists`, `containers`, `states`, `screens`, `conversation`.

## Which example to copy

| Screen type | ID | Shows |
| --- | --- | --- |
| Openable list | `example-list` | search, filter chips, rows, swipe actions, Load more, pull-to-refresh, FAB |
| Web table equivalent | `example-table` | data rows, segmented filter, Previous/Next |
| Single item detail | `example-detail` | header, status, notice, facts, history, bottom bar, More menu |
| Create form | `example-form` | labelled fields, inline validation, 1 primary action |
| Saved settings | `example-settings` | auto-saving grouped rows, saved line, confirmed destructive action |
| Channel/thread/chat | `example-conversation` | transcript, Earlier messages, dividers, sending/failed msgs, composer |
| Chat actions & threads | `example-chat-actions` | rows, msg actions, reactions, reply summary, highlighted attachment, failed/retry, staged composer |
| Workflow editor | `example-workflow` | editable graph, labelled outcomes, alt step list |
| Section front page | `example-dashboard` | stat tiles, WIP card, short link-out list |
| Setup step | `example-setup` | progress, 1 decision, step list, Continue/Back |
| Overlays | `example-overlays` | sheet, select sheet, confirm, actions, toast |
| Open overlay states | `example-overlay-states` | open form sheet, searchable select sheet, paginated attachment preview, toast |

Formatted message text: `NessieRichText` (host validates link destinations; Compose/RN use callback, SwiftUI uses `openURL` or attributed string).

## How lists page

- **Load more:** `NessieLoadMore` last row (button, never infinite scroll); conversations place it at top as "Earlier messages".
- **Pager:** `NessiePager` under rows ("Page 2 of 7" if count known).
- **Pull to refresh:** reloads page 1 via `NessieScreen` / `NessieList`.
- Loading/error/empty: `NessieLoadState` (skeleton -> retryable error -> content); `NessieEmptyState` only after fetch resolves empty.

## Using it

Wrap root once:
- SwiftUI: `ContentView().nessieTheme(theme).environment(\.nessieStrings, strings)`
- Compose: `NessieTheme(theme = theme, strings = strings) { content() }`
- RN: `<NessieThemeProvider theme={theme} strings={strings}>{children}</NessieThemeProvider>`

- **Theme scopes:** `content`, `navigation`, `bar` (CSS color strings in app; built-in light/dark for previews).
- **Text scaling:** Compose/RN `textScale` (`1` = follow device); SwiftUI `dynamicTypeSize` (propagate to UIKit `UITextView` via `traitOverrides` and `UIFont` via `compatibleWith`).
- **Tones:** `neutral`, `accent`, `info`, `success`, `warning`, `danger` (never raw screen colours).
- **Strings:** pass translated text; built-in labels ("Try again", "Load more", "Page 2 of 7") come from `NessieStrings`.
- **Naming parity:** SwiftUI modifiers pair with Compose/RN components (`nessieBottomBar`/`NessieBottomBar`, `nessieSheet`/`NessieSheet`, `nessieToast`/`NessieScreen.toast`). Compose uses enum variants (`NessieButtonVariant.Primary`), `onClick`/`onChange`, `isPresented` (`NessieConfirm`, `NessieSheet`, `NessieActions`).

## Changing the library

- **Tokens/icons:** edit JSON -> `pnpm --filter @nessie/mobile-ui generate` -> commit generated Swift/Kotlin/TS (never hand-edit).
- **Components:** follow the 4 rules across SwiftUI, Compose, RN + galleries + `proposed` catalogue entry + screenshots.
- **Word check:** `node scripts/lint-native-words.mjs` (in `pnpm lint`) catches missing catalogue keys (missing keys compile and render raw).
- **Lint & Bella:** `pnpm lint:mobile-ui` checks generated files, catalogue/library/gallery/HTML parity, and bar icons; `pnpm mobile-ui:catalogue` rebuilds `docs/design-system/mobile-ui/index.html`.
  - Repo root Bella: `mobile-ui` (ESLint, typecheck, RN unit tests).
  - `packages/mobile-ui` Bella: `ios` (SwiftLint, simulator unit tests, phone/tablet light/dark screenshots), `compose` (Kotlin tests, warnings-as-errors, gallery app), `rn` (isolated RN check), `android-bundle` (RN gallery bundle).

## Documents, editing and time-based data

- **Inline links / Markdown editing:** `NessieRichText` (Foundations), `NessieRichTextEditor` (Inputs; host owns draft, merge fields, media).
- **Letter-style page:** `NessieInlineField` rows + `NessieRichTextEditor` (`page` style, grows w/ text so page scrolls) + `NessieRichTextBar` above keyboard (`safeAreaInset` SwiftUI, `floating` Compose, `bottomBar` RN). `NessieTopBar` puts `primary` last on trailing side; iOS sets `nessieHostDressesBar` so `nessieTopBar` adds only title + buttons.
- **Non-Markdown editing:** `NessieStyledTextArea` + `NessieFormatBar` (range-replacement diffs, host returns new caret; toolbar reflects selection/caret formats).
- **Diffs:** `NessieTextDiff` (minus + strikethrough removed, plus + underline added; never rely on colour alone; used by doc history, edited Outbox, agent text changes).
- **Anchored annotations:** `NessieAnnotatedText` (tap opens note, selection offers 1 action; VoiceOver/TalkBack expose marks/actions; `DocsPassages` follows `packages/schemas/src/kb-anchor.ts`).
- **Attachments:** `NessieAttachmentPreview` (host loads authorized image/PDF page; Save/Share separate).
- **Audio/video:** `NessieMediaPlayer` (Containers; renders `NessieMediaState`, emits `NessieMediaAction`; host owns `AVPlayer`/Android `MediaPlayer`, download, `NessieMediaLabels`, single-active rule; pass player when ready; RN renders host `picture`).
- **Calendar & charts (Lists):** calendar lanes share elapsed-time scale + labelled events/agenda. Charts: `NessieSeriesChart` (lines/areas/columns), `NessieBarRows`, `NessieDonutChart`, `NessieGauge`, `NessieScatterChart`, `NessieSparkline` using `NessieChartTone` (12 series tones, status, or folded rest). Always pair colour w/ legend/text values + VoiceOver/TalkBack elements. RN renders plain views (curves straight).
- **Arrangeable dashboards:** `NessieArrangeGrid` (drag + menu + a11y actions; host owns per-width layout, `onChange` save, `NessieArrangeLabels`; 1-column changes order/height only).

## Workflow diagrams

- `NessieWorkflowCanvas` (Lists) for read-only + editable workflows; host owns config, validation, save state (pass labels, IDs, positions, links only). Provide non-drag selection/connection; both halves of input dot accept drops; leave room for initial output rows.
- Code/expression/JSON inputs disable autocap/autocorrect: Admin `verbatim`, SwiftUI input modifiers, Compose `keyboardOptions`, RN `autoCapitalize`/`autoCorrect`.
- Auto-laid-out graphs: pass `NessieDiagram` (no positions) to same canvas. `fitted` (inline card -> expands) vs `explorable` (pan/zoom sheet). Always pair w/ equivalent list (list first when screen reader active). Conversations draw team diagrams + Mermaid flowcharts only (other Mermaid kinds stay source).

## Marks and pickers

- `NessieBrandMark` / `NessieStageMark` read `tokens/marks.json` (no network fetch or generic fallback); valid leading row element.
- `NessieListRow` supports `stageTag` (name + stage). Options with marks use a row sheet (not system picker).
- User colours: `NessiePersonTone` (never status tone). Colours: `NessieColorPicker` (swatches, HSL, hex).
- Unavailable choices stay visible via `NessieChoiceRow` `lockedReason` or disabled (font choices render in own font). Pictures: `NessiePictureGrid`.

## Emails made of blocks

- `NessieEmailCanvas` (always light, LTR, fixed text size) previews/edits `NessieEmailPage` (`NessieEmailEditor` reports select/type/add/move; every block provides `actions` for drag parity; pass `page.sources` images or grey frame renders).
- `NessieEmailThumbnail`: memory-cached by `key` (change key on edit; check cache before loading email; pass page once images exist). RN renders live and reorders via actions (no drag).

## Spreadsheets

- `NessieSheetGrid` + `NessieFormulaLine` (grid is formula-agnostic; host provides non-default sizes — `0` hides — single-cell value/style lookup, and viewport blocks via `onShow`).
- Tap selects, 2nd tap edits, handles stretch, header selects row/col, selected col shows resize grip (omit `onEdit`/`onResize` for read-only). Actions in compact `NessieBottomBar`/menus (no icon strip).
- Uncalculated edits show `isPending`; refusals show under formula line. Col A stays left in every locale; formula line follows reading direction. Plain cells follow theme; filled cells pick readable ink. Full a11y actions + full-size handle/grip touch targets.
- **Record tables:** same grid w/ `records` (`NessieSheetRecords`): column name, type icon, sort; header tap opens menu; draggable edge within `widths`; optional `onTick` row/corner checkboxes; sticky `footings`; cell types `choice`, `check`, `link` (ellipsis clip); `editor` (`NessieSheetEditor`) overlays single-cell draft + refusal. Used by `TableGrid` on both apps.

## Drawings from a file

- `NessieVectorImage` draws SVG without web view, scripts, or network. Parse bytes off main thread into `NessieVectorDocument` (supports shapes, paths, groups, transforms, gradients, text, clips, markers, refs, plain CSS, embedded images). Unsupported (sets `isComplete = false` -> note + Share): filters, masks, patterns, repeating gradients, text-on-path, linked files. Refuse files with entity declarations. RN supports straight segments, curves, flat fill, plain text only. Portraits keep stricter rules.

## Pages made elsewhere

- `NessieDrawnPage` renders `NessieDrawnDocument` (`packages/mobile-ui/src/containers/drawnPage.ts`) without web view (`fitted` / `explorable`, keeps own light/dark colours, image map by doc key, `onAction`, `reach` scroll-to-box).
- App source: `mobile/src/core/services/drawing` (JS parses HTML/CSS or runs wireframe engine; serves Swift/Kotlin `DrawingReader` 1 request at a time).
  - Security: strip scripts/frames/event attrs; forms non-interactive; stylesheets/SVGs/images only from same space w/ caller access (stock from user's server). Links only to page anchors or space files (else plain text).
  - Unknown elements show labelled box; screen notes browser fidelity difference + offers Share. HTML follows reader text size; wireframes keep designed width/type.
  - Supported CSS extras: `@layer` loses to unlayered, `cqi` uses nearest container width, zero-blur inset shadow draws line, `:target` reveals linked section.
  - Omitted: floats, scroll boxes, radial/conic gradients, blurred inset shadows, masks, clip paths, `@container`, nested rules, hover, web fonts, video, audio, icon fonts.
  - Live drafts: conflated 1-at-a-time (`DocsNewest`, `conflate`); blank draft never replaces existing page.
- HTML source editing (`DocsHTMLEdit`, `DocsHtmlEdit`): keep autosave/merge/conflict aligned w/ `html-session.ts`, `html-merge.ts`, `useHtmlAutosave.ts`.

## Coding sessions

A T3 session looks like T3 Code's own app, at the developer's request (28 December 2026): the same letters, sizes, colours, spacing, folding, composer and model picker. This is the one exception to rule 1.

- The screens are `ios/T3/` and `works/nessie/chat/t3/`. Colours and type come from `T3Look` in each, and nothing outside those folders may use it. iOS writes in the system font, Android in DM Sans, as T3 does.
- What a session shows is not decided in Swift or Kotlin. `packages/t3-feed` runs T3's own feed and model picker rules, taken from one pinned commit by `scripts/extract.mjs`, and answers with rows. The phones draw rows.
- An opened group of tool calls stands in a box 256 points tall that scrolls inside the session, with faded edges, as in T3. Rows are measured before they are placed, so opening one never moves what is being read.
- To follow a newer T3: run the extraction at the new commit, then the package's tests, then compare both phones with T3's app.
- Icons are the ones T3's own apps draw: SF Symbols on iOS (`T3Symbol`), Tabler on Android (`T3Glyph`, written by `scripts/glyphs.mjs`). File names are chips with Pierre's file icons (`ios/T3/FileIcons`, packaged for Android by `file-icons.gradle`). Menus use `tokens/icons.json`, provider marks `tokens/marks.json`, sheets and swipe actions the library.
- On a phone the sessions list and a session stand on T3's paper, with no tab bar under a session (`wearsT3` and `isFullScreenTaskRoute` in `mobile/src/core/navigation/address.ts`). On a tablet the bar keeps Nessie's rail colour.

## What is not in it

Code editors, drag-and-drop boards and the terminal keep the native renderers they have; none is a web page. Raise gaps under rule 2. New native screens use shared SwiftUI + Compose components from day one.
