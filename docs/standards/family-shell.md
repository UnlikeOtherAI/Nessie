# The family look and the family shell's shared parts

Part of [the design system](design-system.md). A team whose interface is
`family` is drawn with a design system of its own, `packages/family-ui`
([README](../../packages/family-ui/README.md),
[gallery](../design-system/family-ui/index.html)): one set of tokens and the
same components in React, SwiftUI and Compose, for the web, iPhone and iPad,
and Android. Where the frame sits and how its sections are registered is in
[navigation](../navigation/overview.md#family-shell).

## The look

- The page is white. For a grown-up and a child alike it follows the device
  into the dark and is then near black. Nothing stands on a tinted sheet of
  paper, and a card is a heading over rows with fine lines between
  them, not a box.
- One blue marks what can be pressed and what is chosen. The only other colours
  are a person's own and the four that say alert, good, danger and new.
- The platform's own type: San Francisco on Apple, Inter on Android and the web.
- A person is a round disc with their letter or picture, in their colour, on
  every screen.
- A child gets the same screens and parts, larger and with fewer things on
  them: `data-family-view` is `grown-up`, `child` or `young`, and the tokens'
  `--fam-scale`, `--fam-press` and `--fam-portrait` follow it. There is no
  separate children's theme.

## Tokens: `data-shell`

`packages/family-ui/tokens/tokens.json` is the source. It generates
`tokens.generated.css` (`--fam-*`), a Swift file and a Kotlin file; no
component or screen on any platform writes a colour, a size or a duration of
its own. `pnpm lint:family-ui` checks the three platforms against the
catalogue, and the package's test checks the contrast of every pair of colours.

`ThemeProvider` writes `data-shell="work"` or `data-shell="family"` on the
document in the same layout effect as `data-theme`, before content first
paints. The family's colours do not depend on the theme a person chose for
work.

One block at the end of `admin/src/styles.css`, `:root[data-shell='family']`,
gives the shared tokens (`--main`, `--panel`, `--line`, `--tx`, `--accent` and
their neighbours) the family's values, so a work component a family screen
reuses takes the family look without a fork. The older `--family-*` names are
aliases of `--fam-*` in the same block; new code reads `--fam-*`.

## Shared parts

A web screen builds with `@nessie/family-ui` (`FamSection`, `FamRow`,
`FamTickRow`, `FamEntry`, `FamHours`, `FamNotice`, `FamButton` and the rest of
the gallery). `admin/src/family/shell/index.ts` adds what needs the app around
it, each wrapping a shared primitive rather than forking it:

- `FamilyPage`: the frame a screen is drawn in. Its header is the one
  `ScreenHeader` at the family's scale (title as the screen's `<h1>`, optional
  line above it and actions, the shared Back doorway, the screen published to
  the native bar), then the content.
- `FamilySplitLayout`: a list and what is open from it, side by side where
  there is room and as two screens on a phone.
- `FamilyCard`: a section with an optional heading.
- `FamilyButton`: `FamButton`, placed by the pages as `family-button`.
- `FamilyFormDialog`: a short form in the shared dialog.
- `FamilyEmptyState`: a helper's portrait, an optional heading, one sentence and
  an optional action.
- `HelperPortrait`: a helper's portrait from `admin/public/family/helpers/`.
- `familyAsset(path)`: an address under `admin/public/family/` that follows the
  admin's base path, so it also works under `/app` on the family host.

The signed-in person's own picture is `FamilyPicture`; anybody else is
`FamDisc` with `familyPerson(…)`. A shared screen inside the family shell (a
conversation, a picker) keeps its `UserAvatar`: the shell gives
`PersonPictureContext`, and it draws the same disc. The More sheet is the
shared `Sheet`.

The sidebar names the family. A phone has none, so Home's line above the
greeting names it when the person belongs to more than one.

The native apps draw their screens with the same names from the pod
`NessieFamilyUI` and the Compose module `nessie-family-ui`. Sheets, menus, form
fields and dates come from `packages/mobile-ui`, dressed by its `NessieLook`
([mobile design system](mobile-design-system.md)).

- **A person's colour** is one rule, in the library: an element names it with
  `data-person-colour` (`orange`, `blue`, `green`, `violet`, `pink`, `sun`, or
  `family` for what is the whole family's). A section never maps the palette
  itself. Every section takes the colour a person chose (`person.colour`) and
  gives the family's turn only to people who chose none.
- **The Calendar is drawn against the clock.** `FamHours` places a day's
  entries by their time, side by side where they overlap; what has no time
  stands above the hours. A phone shows one day and a strip of seven to choose
  from, a wider screen the seven beside each other. The sums are the same on
  every platform and are held by `packages/family-ui/tests/hours.json`. On a phone today
  opens at the present hour; what ended before it stands behind "Earlier". A clash is
  said in words only while it is still ahead.
- **A page is never wider than its frame.** `.family-page` takes the frame's
  width and no more, so a title too long for a phone is cut short with an
  ellipsis by the shared header. A header whose actions would leave the title
  no room gives the phone a shorter label (People's "Invite").
- **A family's chat box and note toolbar are the shared ones, narrowed.**
  `FamilyConversation` provides `ComposerPolicyContext`
  (`components/features/channels/composer-policy.ts`): mention, emoji, files
  and voice, no `#` room mention, research brief, goal, computer run or
  browser, and `@` offers the family's helpers and the person's own Nessie,
  never the app's work agents. A note's editor is `RichTextEditor` with
  `plain` (through `PageEditorForm`'s `plainFormatting`): bold, italic,
  headings, lists, quote and link, without code, code blocks or `[[` page
  links.
- **The assistant is Nessie.** Wherever a family sees a Personal Assistant's
  stored name, `useFamilyAssistantName` and `shownAgentName`
  (`components/shared/assistant-name.ts`) show Nessie instead: the chat feed,
  the `@` list, the parents' reader and the child cards. A work team keeps the
  stored name.

## Words

Family copy says family, parent, other grown-up, child, helper, chat, list,
note, safe and house rules; never team, organisation, agent, channel, board or
secret. Identifiers keep the existing names. Family words live in the
`family-*` namespaces, in British English and Czech
([interface-scoped namespaces](localization.md#interface-scoped-namespaces)).
