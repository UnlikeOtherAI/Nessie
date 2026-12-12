# The family look and the family shell's shared parts

Part of [the design system](design-system.md). A team whose interface is
`family` wears the look of the family mockups
(`docs/plans/2026-11-17-family-teams/mockups/`) and the family website
(`web/src/family/family.css`): warm paper, white cards with large radii, the
logo's four colours and chunky rounded buttons. Where the frame sits and how
its sections are registered is in [navigation](../navigation/overview.md#family-shell).

## Tokens: `data-shell`

`ThemeProvider` writes `data-shell="work"` or `data-shell="family"` on the
document in the same layout effect as `data-theme`, before content first
paints. Every family colour is a token in one block at the end of
`admin/src/styles.css`, `:root[data-shell='family']`:

| Token | Use |
| --- | --- |
| `--family-paper` | The page behind everything (`#fff7ec`) |
| `--family-card` | Cards, the rail, the tab bar, sheets |
| `--family-ink`, `--family-muted` | Text and secondary text |
| `--family-line`, `--family-rule`, `--family-soft` | Card borders, input borders, quiet fills and hover |
| `--family-loch` | The selected section and portrait backgrounds |
| `--family-blue`, `--family-blue-deep` | Primary actions and the button's pressed edge |
| `--family-green`, `--family-sun`, `--family-pink` | The logo's other three colours, for later sections |
| `--family-on-colour` | Text on a coloured fill |
| `--family-radius-card`, `--family-radius-item`, `--family-radius-pill` | 24 px cards, 18 px items, round buttons |
| `--family-font` | A rounded system face where the platform has one |

The same block repaints the shared tokens (`--main`, `--panel`, `--rail`,
`--line`, `--tx`, `--accent` and their neighbours) so a work component a family
screen reuses takes the family look without a fork. It matches with the same
weight as `:root[data-theme=…]` and comes after every theme, so a family keeps
its look whatever theme a person chose for work, and it is light only for now.
No family component names a colour: the shell's layout lives in
`admin/src/family/shell/family-shell.css` and reads only these tokens.

## Shared parts

`admin/src/family/shell/index.ts` exports what every section builds with. Each
wraps a shared primitive rather than forking it:

- `FamilyPage`: the frame a screen is drawn in. Its header is the one
  `ScreenHeader` at the family's scale (title as the screen's `<h1>`, optional
  subtitle and actions, the shared Back doorway, the screen published to the
  native bar), then the content.
- `FamilyCard`: a white card with the family radius and an optional heading.
- `FamilyButton`: `tone="primary"` (blue, with its pressed edge) or
  `tone="quiet"` (outlined).
- `FamilyEmptyState`: a helper's portrait, an optional heading, one sentence and
  an optional action.
- `HelperPortrait`: a helper's portrait from `admin/public/family/helpers/`,
  drawn by `IdentityTile`.
- `familyAsset(path)`: an address under `admin/public/family/` that follows the
  admin's base path, so it also works under `/app` on the family host.

The person's own picture is `UserAvatar` (`FamilyPicture` for the signed-in
person, also where a list shows "You"), and the More sheet is the shared
`Sheet`.

- **A person's colour** is one rule in `family-shell.css`: an element names it
  with `data-person-colour` (`orange`, `blue`, `green`, `violet`, `pink`,
  `sun`, or `family` for an entry of the whole family) and draws with
  `--family-person`. Lists, Calendar, Me, Parents and Home use it; a section
  never maps the palette itself. Every section takes the colour a person chose
  (`person.colour`) and gives the family's turn only to people who chose none.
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
