# The descriptor and the action model

Chapter of [Unified screen bar](overview.md). What one bar is as data, where
that definition lives, and how a tap on any host becomes work in the web.

## 1. Where the definition lives

**`packages/screen-bar` — new — `@nessie/screen-bar`.** A workspace package
with no runtime dependency, exporting its source directly:

```json
{ "name": "@nessie/screen-bar", "type": "module",
  "exports": { ".": "./src/index.ts", "./schema/screen-bar.json": "./schema/screen-bar.json" } }
```

That is the `@nessie/sign-in-surface` shape (`packages/sign-in-surface/package.json:6-10`),
chosen because three toolchains read it and none of them should need
`packages/screen-bar/dist` to exist first: Vite in the admin, `tsx --test` in
`mobile/`'s unit tests (`mobile/package.json` → `"test": "tsx --test src/**/*.test.ts"`),
and Metro in the app. The other packages export `types` from `src` and
`default` from `dist` (`packages/schemas/package.json`), which is right for
Node consumers and wrong for a bundler that transpiles TypeScript itself.

Files:

| file | holds |
| --- | --- |
| `src/types.ts` | the TypeScript types below, hand-written, and the reserved layer key `SHELL_LAYER_KEY = 'shell'` |
| `src/icons.ts` | `SCREEN_BAR_ICONS`: the closed vocabulary and its Material glyph per name |
| `src/parse.ts` | `parseScreenBarMessage(unknown): ScreenBarMessage \| null` and `parseScreenBar(unknown): ScreenBar \| null` — the guards both sides use |
| `src/schema.ts` | the JSON Schema as a `const` object, `$id` `screen-bar.json` — the `$id: …_SCHEMA_PATH` convention of `packages/billing-statement-protocol/src/credits-schema.ts:31` |
| `src/fixtures.ts` | one descriptor per kind and per host situation (the Channels root, another root, detail, stage, panel, shell row) |
| `schema/screen-bar.json`, `fixtures/*.json` | generated from `src/` by `scripts/generate-artifacts.mjs --check`, exactly as `packages/billing-statement-protocol/scripts/generate-artifacts.mjs` does; `build` runs `--check`, `generate` runs `--write` |
| `tests/` | `ajv` (already a dev dependency in `api` and the billing protocol) validates every fixture against the schema **and** asserts `parseScreenBar` accepts exactly what the schema accepts on the fixture set plus a table of malformed variants — so the parser and the schema cannot drift apart |

Why a JSON Schema at all, when both renderers are TypeScript: it is the
"JSON that defines what is in the bar" Ondrej asked for as a document, it is
what a Swift or Kotlin renderer would validate against if one is ever written,
and the drift test is what keeps the hand-written parser honest. It is
generated, never hand-edited. It carries no version field: nothing would ever
branch on one — the wire has one shape and both ends change in one PR — and a
future shape change is a new `$id`, declared where the schema is.

**Consumers.** `admin/package.json` gains `"@nessie/screen-bar": "workspace:*"`;
`admin/src/navigation/screen-bar.ts` keeps the store and imports the types
from the package rather than declaring them (:37-82 today, deleted). `mobile/package.json`
gains the same dependency; `mobile/src/lib/native-shell-layout.ts:66-119`
(`NativeScreenBar*`) and the guards at `native-shell-message.ts:204-238` are
deleted in favour of the package.

**Metro.** Expo SDK 55's `expo/metro-config` detects a pnpm workspace and
watches the workspace root, and the linker is already hoisted for Metro's sake
(`pnpm-workspace.yaml` → `nodeLinker: hoisted`), so a raw-TypeScript workspace
package most likely bundles with `mobile/metro.config.js` left as it is
(`getDefaultConfig(__dirname)`, nothing else). That is confirmed, not assumed:
B2's first task is one bundle (`npx expo export --platform ios`) against a
build that imports the package. If Metro cannot see it, the fallback is the
two settings a file outside the project root actually needs — `watchFolders`
with `packages/screen-bar`, so Metro watches and serves it, together with
`resolver.nodeModulesPaths` (or `extraNodeModules`) so the specifier resolves
from there; `extraNodeModules` on its own maps the name and still cannot serve
the file. Never a copy of the types into `mobile/`.

Mobile's tsconfig extends `expo/tsconfig.base`, not the root
`tsconfig.base.json` (`mobile/tsconfig.json`); the package's own tsconfig is
`strict` with `noUnusedLocals`, so it typechecks under either.

Turbo needs nothing new: `typecheck` and `build` already run `^typecheck` /
`^build` first (`turbo.json:11-13, 48-53`), and the `test` leg for "every other
package" (`scripts/ci-tests.mjs:23`) picks the package's tests up because it
has a `test` script.

## 2. The schema

Everything is plain data; nothing here is a function.

```ts
export type ScreenBar = {
  title: string
  subtitle: string | null
  leading: ScreenBarLeading | null
  items: ScreenBarItem[]              // trailing, already in the publisher's order
}

export type ScreenBarLeading =
  | { kind: 'back'; label: string }   // the accessible label; the chevron draws no text
  | { kind: 'team'; label: string }   // the team's name; avatar comes from nessie:team

export type ScreenBarItem = ScreenBarItemBase & (
  | { kind: 'button'; submit: boolean }
  | { kind: 'link'; href: string; external: boolean }
  | { kind: 'menu'; entries: ScreenBarMenuEntry[] }
  | { kind: 'toggle'; checked: boolean }
  | { kind: 'account' }               // avatar, presence and status come from nessie:account
  | { kind: 'focus'; checked: boolean }
)

type ScreenBarItemBase = {
  id: string                          // unique within the bar
  label: string                       // translated by the publisher
  accessibilityLabel: string | null   // when the spoken name differs from the drawn one
  icon: ScreenBarIcon | null
  priority: number                    // higher survives longer; the web's existing meaning
  collapse: 'auto' | 'never'          // 'never' is today's `pinned`
  primary: boolean                    // at most one per bar
  disabled: boolean
  selected: boolean                   // "on right now": a live call, an open search
  tone: 'danger' | null
  badge: number | null                // a count; 0 and null draw nothing
}

export type ScreenBarMenuEntry =
  | { kind: 'item'; id: string; label: string; icon: ScreenBarIcon | null
      checked: boolean | null; checkbox: boolean; disabled: boolean
      detail: string | null; href: string | null; external: boolean }
  | { kind: 'separator'; id: string }
  | { kind: 'note'; id: string; label: string }
```

The wire envelope, one message per layer change:

```ts
export type ScreenBarMessage = {
  type: 'nessie:screen-bar'
  layerKey: string | null             // 'section:depth:key', the reserved 'shell', or null
  bar: ScreenBar | null               // null: this layer has published nothing yet
}
```

`layerKey: null` (with `bar: null`) says the stack has no current layer — the
layout is `split`, so the viewport has unpublished it
(`PhoneNavigationViewport.tsx:403-407`). It is what the bridge already posts
in that state, because `useCurrentScreenBar` yields a null key
(`screen-bar.ts:242-245`) and the post is not gated on one
(`NativePhoneNavigationBridge.tsx:98-107`). The shell then draws its shell row if it holds one and a
bare band otherwise; it is the one signal that switches a host between the two
bars, and it needs no second message. `nessie:screen-transition` is unchanged
(`admin/src/navigation/screen-bar.ts:269-287`;
`mobile/src/lib/native-shell-message.ts:247-265`).

**`shell` rides the same message.** The tablet shell row
([publishers-and-renderers.md → "iPad and Android tablet"](publishers-and-renderers.md#ipad-and-android-tablet--the-shell-row))
is a bar of exactly this shape published under the reserved key `shell`, and
it travels on `nessie:screen-bar` rather than a type of its own. A second type
would mean a second guard and a second reducer slot carrying no new
information; one key in one store is what a bar per layer already is. The key
cannot collide with a stack layer — stack keys are `section:depth:key` and
contain colons (`phone-navigation-stack.ts:48-49`) — and the native reducer
treats it as the one key that never becomes the current screen
(`native-screen-bar-state.ts:79-90` gains that branch): a shell post writes
`bars.shell` and leaves `currentLayerKey` and any running transition alone.

The fields, and why each is there:

- **`subtitle`** is the one genuinely new lane. It is a string: the web's
  `subtitle` slot is a `ReactNode` today and three callers pass rich blocks —
  `AgentPageHeader` passes `AgentIdentityBlock`
  (`components/features/agents/page/AgentPageHeader.tsx:95-112`),
  `ProjectPageHeader` a node (:75-82), the spreadsheet pane a toolbar through
  `below` (`SpreadsheetPane.tsx:618`). Those keep a page slot (renamed
  `subtitleContent`) and stay with the page under a native bar, exactly as
  `eyebrow`, `leading` and `tabs` do now (`ScreenHeader.tsx:183-227`). A
  sentence — Connected mail's account line (`pages/ConnectedMailPage.tsx:280-289`),
  the thread panel's channel label (`ThreadReplyPanel.tsx:258-263`), the
  dashboard's revision line (`DashboardWorkspacePanel.tsx:125-129`) — travels.
- **`leading`** is declared, never derived. Today the lanes are derived from
  "did this layer publish a Back" (`native-shell-layout.ts:203-205`), which is
  what forces the `rootKeepsToolbar` exception (`ScreenHeader.tsx:140-157`)
  and the iPhone/Android fork at `native-shell-layout.ts:187-207`; all three
  are deleted. A `team` leading owns the title lane: at such a layer no host
  draws `title` or `subtitle`, and the team's name stands where a title would
  — today's root band (`NativePhoneHeader.tsx:152-177` draws no centre title),
  now a rule of the descriptor rather than of one shell.
- **`items`** and a menu's **`entries`** carry `separator` and `note`, which
  today's wire filters out (`components/shared/screen-bar-actions.ts:26-31`).
  A sheet that cannot draw a separator skips it; a note becomes the sheet's
  message on iOS and a footer row on Android; the web draws both as it does
  today (`PageHeaderMenu.tsx:47-69`).
- **`collapse`** is `pinned` under a name that says what it decides
  (`page-header-action-types.ts:74-77`). **`accessibilityLabel`** and
  **`badge`** are new lanes; every other field is today's `ScreenBarAction`
  field under the same name and meaning (`screen-bar.ts:39-60`).
- **`account`, `focus`, `team`** are the shell items. They carry no picture and
  no presence: the shell already holds those from `nessie:account`
  (`UserMenuTrigger.tsx:104-126`) and `nessie:team` (`TeamSwitcher.tsx:183-202`),
  and the web draws them from its own session. Sending them again would be a
  second copy of one fact. Their `icon` is always `null`: each host draws them
  as the dedicated controls it already has — the presence avatar, the animated
  moon, the avatar-name-chevron team lane — never as a generic item with a
  mark. `focus` is declared by the Channels root and by the shell row, and by
  nothing else ([publishers-and-renderers.md → "Shell items"](publishers-and-renderers.md#screenheader-declares-every-bar)).
- **`link.external`** is declared rather than inferred from `target`, so a
  host never has to parse an `href` to decide whether to leave.
- **Not carried:** `checked` on a non-toggle, `submit` on a non-button,
  `hasDescriptor` (a `null` bar says it), and `perform`, which is never on the
  wire.

Not in the descriptor, and stated so nobody looks for it: `eyebrow` (a
page-row string), `leading` React nodes (an avatar editor), `tabs`, `titleInput`
(the workflow designer's field — the bar's `title` is its value, as today,
`ScreenHeader.tsx:132`), `custom` render actions, `titleAside`, the Knowledge
bottom `actionBar` (`KnowledgePane.tsx:78-80`), and any per-item `confirm`.
Confirmation belongs to the handler: the web already opens its `ConfirmDialog`
from the action, that dialog works inside every shell's WebView, and a native
confirm would be the second dialog system `docs/navigation/overlays.md` §7
forbids.

### Icons

`ScreenBarIcon` is a closed union in `packages/screen-bar/src/icons.ts`. Every
name is an `IconName` of the admin registry
(`admin/src/components/primitives/icons/registry.ts:143-261`, 119 names), so
the web draws it with `<Icon name>` and nothing else; the table beside each
name is the Material glyph `@expo/vector-icons/MaterialIcons` draws, which is
what the iPhone bar and the iPad toolbar already use (`NativePhoneNavBar.tsx:12, 41-43`;
`IpadNativeToolbar.tsx:3`). The initial vocabulary is what the inventory needs,
and every name in it exists in the registry today:

| name (web registry) | Material | first users |
| --- | --- | --- |
| `plus` | `add` | New (Docs, agents, computers, keys) |
| `search` | `search` | conversation search, Search root |
| `settings` | `settings` | Docs settings, board configure |
| `ellipsis` | `more-horiz` | More |
| `filter` | `filter-list` | board and list filters |
| `refresh` | `refresh` | Clients dashboard |
| `pencil` | `edit` | rename |
| `star` | `star` | favourite |
| `notifications` | `notifications` | Alerts |
| `history` | `history` | Recent channels, history |
| `users` | `group` | members, people |
| `share` | `share` | share |
| `trash` | `delete` | remove, danger |
| `check` | `check` | Done |
| `x` | `close` | close, cancel |
| `download` | `download` | export |
| `upload` | `upload` | upload |
| `sliders` | `tune` | sort, view options |
| `columns` | `vertical-split` | the two-pane tool doorway (today's `panel-right`) |
| `bookmark` | `bookmark` | saved |
| `mail` | `mail` | mailbox |
| `message` | `message` | message |

The shell items are not in this table by design: `account`, `focus` and
`team` are drawn as dedicated controls on every host (above). The web's Focus
control is today an inline SVG in the rail (`SidebarRail.tsx:127-130`), which
the icon ratchet tolerates only by allowlist (`admin/test/icon-library.test.ts:32`);
B1 registers `moon` (lucide `Moon`) in the registry and gives the rail and the
header one `FocusModeButton` that draws `<Icon name="moon" />` with the
pressed state, so the moon exists once on the web. `moon` stays a registry
name, not a `ScreenBarIcon`: nothing on the wire names it.

Two tests keep the table from rotting, one on each side:
`admin/test/screen-bar-icons.test.ts` (new) asserts every `ScreenBarIcon` is in
`ICONS`; `mobile/src/lib/screen-bar-icons.test.ts` (new) asserts every Material
name exists in the `MaterialIcons` glyph map that ships with `@expo/vector-icons`.
A new name is one row in the package and, if the registry lacks it, one lucide
mark registered first — the rule at `docs/standards/design-system.md:148-163`.
A name a renderer does not know draws the item's label; an item is never
dropped for want of an icon (today's rule, `screen-bar.ts:33-35`).

Pages author these names in B1, and B2's renderer draws every name in the
vocabulary, so the order the two land in does not matter and the one PR ships
with both. Until B1 lands, `toPublishedBar` fills the wire's `icon` from what
`barIcon` already carries — `columns` for the one doorway that has a glyph
today (`chat-tools.ts:186`) and `null` for everything else — and B1 deletes
`barIcon` and that mapping together; no second icon field is introduced to
bridge the gap.

Chosen against SF Symbols on iOS: a third glyph family, a new dependency
(`expo-symbols` is not in `mobile/package.json`), a second table to keep in
step, and the bar already draws Material on both platforms. The 2026-09-05 plan
refused the same table for the same reason (§7). It stays open as a later
change to `icons.ts` alone — a `sfSymbol` column and one renderer branch — if
the Material glyphs ever read wrong beside iOS system chrome.

### i18n

Labels are the publisher's. The web translates every `label`,
`accessibilityLabel`, `subtitle`, `title`, `note` and `detail` through
`react-i18next` in the seven catalogues under `admin/src/i18n/locales/`, and the
strings travel finished. A language change re-renders the header, which
re-publishes, which posts (the descriptor is compared by value, so nothing else
posts).

The native side adds words of its own in exactly five places, and every one is
already a key in `mobile/src/i18n/locales/<locale>/native.json`, which
`scripts/lint-translations.mjs:299-333` checks across the seven catalogues:
More (`toolbar.moreActions`, :16), Cancel (`toolbar.cancel`, :18), the team
lane's fallback name and label (`account.team`, `account.switchTeam`, :22-23),
the account control (`account.menu`, :21) and Focus (`focus.turnOn`,
`focus.turnOff`, :26-27). A sheet's title is the screen's `title` and a menu
sheet's title is the item's `label`, both from the descriptor. No tranche adds
a native key; the two defects the inventory found are fixed in passing: the
overflow sheet's hard-coded `'Cancel'` (`mobile/src/lib/native-screen-bar.ts:51`,
which bypasses `toolbar.cancel`) and `ThreadReplyPanel`'s hard-coded
`'Thread'` / `'Announcement'` / `'Back to channel'`
(`ThreadReplyPanel.tsx:239-243`), which move into the admin's `common.json`.

### Priority and collapse

- **Web:** unchanged in kind. `useResponsivePageHeaderOverflow` measures the
  rendered controls and sheds the lowest `priority` into More first
  (`useResponsivePageHeaderOverflow.ts:82-138`); `collapse: 'never'` is
  today's `pinned` (`responsive-page-header-layout.ts` `partitionPageHeaderActions`)
  and is honoured absolutely there, as it is now.
- **Native phone bar:** a rule of the window's width, never of text, because a
  bar that measured labels at runtime would move under the reader. The
  trailing lane is a row of 44pt slots, and how many there are is a pure
  function of two facts — the window width and the leading lane's kind —
  computed in `native-screen-bar.ts` (replacing `partitionNativeScreenBarActions`,
  :23-32) and unit-tested per width class:
  - **A `back` layer.** The two side lanes share one width so the title stays
    on the bar's centre (`NativePhoneNavBar.tsx:433-434`), and the title lane
    keeps at least 140pt, so the budget is
    `min(3, floor((width − 140) / 2 / 44))`: **2 slots** at 375–413pt,
    **3 slots** from 414pt. A `primary` with a label and no icon is a text
    button and counts as two slots; with an icon it is one.
  - **A `team` layer.** No title lane, and the team lane is the elastic one:
    it is `flex: 1` with a floor of 46pt (avatar and chevron), its name on one
    line truncating with an ellipsis and hidden altogether below a 72pt name
    width — still spoken in the lane's accessibility label. The budget is
    `min(4, floor((width − 46 − 72 − 16) / 44))`: **4 slots** from 375pt,
    which leaves the name at least 60pt on a 375pt phone and more on every
    wider one. The name gives way before any slot does.
  - **Filling the slots**, in order: the `primary` item; items with
    `collapse: 'never'` by descending `priority`; the rest by descending
    `priority`. `account` and `focus` are pinned by id — `account` takes the
    trailing-most slot on a `team` layer and `focus`, where the bar carries
    it, the one beside it; neither is ever shed — so on native
    `collapse: 'never'` is an ordering preference within the budget rather
    than the absolute promise the measured web lane can make, and the plan
    says so here rather than letting a 375pt phone discover it. The shell
    items a root appends rank below the page's own items, so a page's
    controls take slots before Alerts and Recents do.
  - **More is guaranteed.** Whenever any item is left over, the last unpinned
    slot is More, which holds everything that did not fit — disabled items
    included, because a control that vanishes when it cannot be used is a
    control nobody can find (`native-screen-bar.ts:15-16`). So on a 375pt
    phone the Channels root reads team · 🕘 · 🔔 · ☾ · avatar — four items in
    four slots, no More; the Projects root reads team · 🕘 · 🔔 · avatar with
    a slot to spare; the Docs root, whose own New and Sort join Recents,
    Alerts and the avatar, reads team · New · Sort · ⋯ · avatar with Alerts
    and Recents inside More; and a detail reads ‹ Title · primary · ⋯ (two
    slots) or ‹ Title · primary · ⋯ · icon from 414pt.
  - The landscape lane (`NATIVE_PHONE_LANDSCAPE_HEADER_HEIGHT`,
    `native-shell-layout.ts:8`) is a `split` layout and draws the shell row,
    not a screen bar, so this rule never meets it.
- **Tablet shell row:** the same filling order with the budget read from the
  layout mode the iPad already computes (`mobile/src/lib/ipad-native-chrome.ts:142-238`):
  `full` draws every item, `compact` the pinned two plus More, `icons` the
  pinned two plus More — which is what puts a toolbar back into the mode that
  has none today.

## 3. The action model

### How a tap travels

The web keeps the meaning; every host sends the address. The store entry in
`admin/src/navigation/screen-bar.ts` becomes

```ts
type Entry = {
  bar: ScreenBar
  handle: string
  onBack: (() => void) | null
  handlers: Record<string, (itemId?: string) => void>
}
```

— the data that goes on the wire beside the closures that do not — and the
bridge registers one pair of globals,

```
__nessieScreenBarAction(layerKey: string, id: string, itemId?: string)
__nessieScreenBarBack(layerKey: string)
```

Both look the layer up in the store (`screenBarFor(layerKey)`, :147-152) and
run that layer's handler; `shell` is a layer like any other here. The pair the
bridge registers today takes no `layerKey` and reads the current bar off a ref
(`NativePhoneNavigationBridge.tsx:148-157`), so a tap on the outgoing lane
during a transition ran the incoming layer's handler of the same id; naming
the layer closes that. A deletes the unkeyed pair; B2 makes the app call the
keyed one.

Rules, each the same on every host:

- **Disabled or unknown is a no-op.** The web answers a tap against its
  **live** descriptor, not the host's snapshot: an item that was disabled or
  removed between the post and the tap runs nothing (today's rule at
  `NativePhoneNavigationBridge.tsx:155` and `screen-bar-actions.ts:60-62`). A
  layer the store no longer holds — the reader navigated away — is the same
  no-op. In development both log a `console.warn` naming the layer and id;
  neither ever throws.
- **What a host may do without the web:** open a `menu`'s sheet or popover and
  send the chosen entry back as `itemId`; draw state (`selected`, `checked`,
  `badge`, `disabled`); animate its own chrome. That is the whole list.
- **What only the web does:** everything with a consequence. A `button`
  with `submit: true` calls `requestSubmit()` on its form by `getElementById`
  (`screen-bar-actions.ts:47-51` — `useId()` ids hold colons). A `toggle` and
  `focus` invert through their own `onChange` / `toggleFocusMode`
  (`providers/FocusModeProvider.tsx:54-56`), and the new state comes back as
  the next descriptor — the host never flips a switch locally, or the two
  would disagree for a frame. A `link` with `external: true` leaves through
  `openExternalUrl` → `nessie:open-external` (`screen-bar-actions.ts:72-78`);
  an internal `href` navigates through the framework. `account` toggles the
  shared web menu at its fixed top-right anchor (`UserMenuTrigger.tsx:91-102, 141-143`),
  `team` opens the team menu (`TeamSwitcher.tsx:162-181`) with the anchor's
  `left` carried as `itemId` the way the shell already passes it
  (`native-webview-actions.ts:46`). Authorization, confirmation dialogs and
  every other decision stay in the web (the rule since `NativePhoneCreationBridge`
  and `NativeIPadToolbarBridge`).
- **Back.** `leading.kind === 'back'` is the header's own Back, not the
  resolver's, for the reason the 2026-09-05 plan gives (§5.3): a Flow that owns
  its Back returns to an address the registry cannot name. The chevron calls
  `__nessieScreenBarBack(layerKey)`; the resolver still answers `hasBack`, the
  edge swipe and Android hardware Back.
- **Stale descriptors.** A host keeps the last bar it was sent per layer and
  never invents one: a layer with `bar: null` renders a bare band, never the
  root lanes (`native-screen-bar-state.ts:13-14`). If a stream of transitions
  ends without a settle, the next `nessie:screen` corrects the current layer,
  as today.

### Ids

Every item and entry id is the publisher's; the package pins only that ids are
unique within their bar or menu (a parse failure otherwise, so a duplicate is
caught in a unit test rather than by a tap that fires twice). The shell items
use fixed ids — `account`, `focus`, `team`, `alerts`, `recents` — so a host may
give them a place of their own (the account avatar at the trailing edge) without
parsing labels.
