# One sidebar menu component

Status: built, 2026-09-29. Every menu named here is drawn by
`admin/src/components/shared/sidebar-menu`, and the classes, wrappers and
stylesheet rules the six menus were drawn with are removed. "What is there
today", "Measured" and "Why they differ" describe the menus as they were
before, and are kept as the reason for the component. The rule a change to a
menu follows is in
[the design system](../standards/design-system.md) → "One sidebar menu".

## Goal

Channels, Projects, Admin, Your settings, Clients and the Documents tree each
draw a menu. They share class names and look alike, but no two are the same.
The goal is one component that a surface hands **data** to and that alone
decides how a row is drawn:

- The look is the Channels menu's, guide line included.
- Every surface keeps its own structure — its sections, its rows, its
  nesting, and what opens when. Only spacing, type and controls become
  common.
- The one thing taken from Projects is the disclosure button: a 22 × 22
  rounded target with a hover fill. It stands where the Channels chevron
  stands today, with more space around it.
- Documents is in scope in its Tree view, and only there. Its Columns and
  List views are a file browser, not a menu, and keep Finder's own rows.
- Children may arrive later than their parent (an agent's conversations, a
  project's boards, a folder's documents).
- Where two menus differ by a pixel, the larger value wins.
- Pictures of people, agents and projects are 20px, as in Documents.
- Icons come from one library ("Icons" below).

## What is there today

| Surface | File | Rows drawn by |
| --- | --- | --- |
| Channels | `layouts/admin-shell/SidebarNav.tsx` and its five sections | hand-written `admin-sb-item` markup |
| Projects | `ProjectsSidebarNav.tsx`, `ProjectRow.tsx`, `ProjectSectionRows.tsx` | hand-written `admin-sb-item` markup |
| Admin | `AdminSidebarNav.tsx` | `SidebarNavLink` |
| Your settings | `SettingsSidebarNav.tsx` | `SidebarNavLink`, hand-written header |
| Clients | `CommsSidebarNav.tsx` | `SidebarNavLink`, hand-written header |
| Documents tree | `knowledge/finder/FinderTreeSidebar.tsx`, `FinderTreeView.tsx` | `FinderRow`, restyled by override CSS |

Shared pieces exist — `primitives/SidebarTree.tsx`, `SidebarMenuSection`,
`SidebarNavLink`, `SidebarEmptyNote` — but they mostly emit class names. The
one that owns geometry, `SidebarTreeLeading` (28px wide), is used by Projects
and Documents and not by Channels.

### Measured

The real stylesheet on hand-built markup carrying each surface's class
names, default theme, a 260px column. Sizes are **rendered**, so a row is
taller than its `min-height` when what it holds is. Positions are pixels from
the column's left edge; a row is `font size, height, corner radius`.

| | Channels | Projects | Admin, Your settings | Clients | Documents |
| --- | --- | --- | --- | --- | --- |
| Section header | 12px/600 uppercase, 30px | 13px/400 sentence case, 29px | as Projects | 12px/600 uppercase, 28px, not a header element | 12px/600 uppercase, 30px |
| Top-level row | 14px, 32px, r8 | 13px, 30px, r5 | 13px, 28px, r5 | 13px, 28px, r5 | 14px, 32px, r8 |
| Child row | 14px, 30px, r8 | 14px, 30px, r8 | — | 13px, 28px, r5 | 14px, 30px, r8; a folder 32px |
| Row's left edge, right gap | 4, 17 | 8, 9 | 8, 9 | 16, 17 | 10, 10 |
| Label starts at | project 63, channel 66 | project 88, section 100, board 124 | 51 | 59, nested 82 | root 54, child 90 |
| Guide line beside children | yes | yes | — | no | yes |
| Disclosure control | 10 × 10, no hover | 22 × 22, r5, hover fill | — | none | none, the row toggles |
| Section "+" | 22 × 22, drawn glyph | text "+", 24 wide squeezed to 21 | — | — | — |

Inside Channels, Direct messages differ from the sections above them: 13px,
28px, r5, left edge 12, with the agent chevron a 12 × 20 target 8px left of
where a project's chevron stands.

In the native shell (`.touch-sidebar`) one Channels list holds rows of four
heights: 38px (projects, their channels, DMs), 32px (Threads), 30px (shared
channels) and 28px (an agent's conversations). The project chevron stays
10 × 10 there.

### Why they differ

1. **A row's look is decided by its ancestor, not by the row.** The Channels
   look is written as `.admin-sidebar-nav …` and `.sidebar-tree-panel …`
   selectors, and only `SidebarNav` carries that wrapper. The same
   `admin-sb-item sidebar-project-tile` markup in Projects falls back to the
   defaults. `styles.css` says so on purpose above the block. This is the
   root cause; the rest follow from it.
2. **Channels holds two row specs.** Projects and Channels sections use the
   tree rows; Direct messages never got them.
3. **Projects mixes both in one branch.** `.sidebar-project-children
   .admin-sb-item` is unscoped, so a 13px project has 14px children.
4. **The touch overrides tie on specificity.** `.touch-sidebar .admin-sb-item`
   beats two-class Channels rules by source order and loses to three-class
   ones, which is how shared channels stay 30px on a phone.
5. **Three disclosure controls, two decorations.** A 10 × 10 button, a 22 × 22
   button, an absolutely placed 12 × 20 button; in Documents and in the
   agent-conversation folds the chevron is not a control at all.
6. **What is open is remembered in many places.** Cookies for the Channels
   sections (`channelsCollapsed`, `projectsCollapsed`, `starredCollapsed`,
   `dmCollapsed`), for projects in Channels (`collapsedProjectIds`), for
   Projects (`projectsNavCollapsed-*`, `projectsNavExpandedIds`,
   `projectsNavCollapsedBoardIds`) and for Admin (`adminNavCollapsed-*`); a
   `localStorage` key for agent conversations; component state in Documents
   and in the conversation folds; the route in Clients.
7. **Row furniture is copied.** The star toggle is written out ten times. The
   unread count has a helper and is written again inside the Personal
   Assistant row. The project "⋯" menu exists twice with different markup
   and icons, both hand-built portals where the design system names
   `Popover` for menus.
8. **Keyboard gaps.** The star is a `span` with a click handler inside the
   row's button. The Channels "⋯" is a `span role="button"` with no key
   handler.

## Proposal

### Where it lives

`admin/src/components/shared/sidebar-menu/`. Not `primitives`: that layer may
import only `lib` and itself (`scripts/lint-admin-layers.mjs`), and the menu
needs navigation's prewarm and the overlay family's `Popover`.

| File | Holds |
| --- | --- |
| `model.ts` | what a surface hands the menu |
| `context.ts` | what the rows of one menu share, and the room a list keeps before its labels |
| `SidebarMenu.tsx` | frame, scroller, groups, headers |
| `SidebarMenuList.tsx` | a list in each of its states, folds, and the adapter host |
| `SidebarMenuRow.tsx` | the row and its controls |
| `SidebarRowMenu.tsx` | the "⋯" on `Popover` |

The stylesheet has one `.sidebar-menu` block with nothing scoped by an
ancestor outside the menu.

A surface builds a model and renders
`<SidebarMenu model={…} expansion={…} />`. No surface writes a sidebar class
name, and the component has no words of its own: every label it reads out —
a chevron's, a star's, a menu's — comes in the model, from the surface's own
catalogue.

### The model

`model.ts` is the authority. In outline:

```ts
type SidebarMenuModel = {
  id: 'channels' | 'projects' | 'admin' | 'settings' | 'clients' | 'documents'
  label: string                 // names the <nav>
  frame: 'aside' | 'pane'       // pane: the Documents tree, inside its Finder pane
  scrollKey?: string            // remembered scroll position (Channels)
  groups: SidebarMenuGroup[]
}

type SidebarMenuGroup = {
  id: string
  domId?: string                // where something outside already finds the list by id
  separated?: boolean           // a rule above it: Admin's Full refresh
  header?: {                    // absent: rows under no header (Threads)
    label: string
    icon?: IconName             // Starred's star
    collapsible?: boolean       // false: a title — Your settings
    startsCollapsed?: boolean   // how it stands when nothing is remembered
    action?: SidebarMenuAction  // the "+"
    unread?: number             // what is waiting under it; drawn only while folded
  }
  items: SidebarMenuChildren
}

type SidebarMenuItem =
  | SidebarMenuRow
  | SidebarMenuFold                                   // Tickets, Documents under an agent
  | { kind: 'heading'; id: string; label: string }    // Clients: Teams, Accounts
  | { kind: 'note'; id: string; text: string; tone: 'quiet' | 'error';
      action?: { label: string; onPress: () => void } }   // try again
  | { kind: 'field'; id: string; render: () => ReactNode }  // Documents: new folder

type SidebarMenuRow = {
  kind: 'row'
  id: string
  label: string
  ariaLabel?: string            // where the label alone does not say: "New conversation with CTO"
  labelNode?: ReactNode         // a name that shortens itself, or carries a mark
  hint?: string                 // "you"
  labelSuffix?: ReactNode       // after the name, in its line: a status emoji
  leading?: ReactNode | { icon: IconName }
  to?: string                   // exactly one of `to` (a link) …
  replace?: boolean
  onSelect?: (event) => void    // … and `onSelect` (a button)
  prewarm?: string
  selection?: 'current' | 'ancestor'
  emphasis?: 'strong'           // a thing that holds others: a project, a folder
  tone?: 'default' | 'quiet'
  disabled?: boolean
  unread?: number
  count?: { text: string; label: string }
  badge?: { count: number; label?: string; testId?: string }
  trailing?: ReactNode          // draft pill, spinner
  star?: { starred: boolean; label: string; onToggle: () => void }
  actions?: SidebarMenuAction[]                        // inline: new board
  menu?: { label: string; items: SidebarMenuAction[] } // the "⋯"
  children?: SidebarMenuChildren | SidebarMenuBranch
  childrenDomId?: string        // an id something outside already finds the children by
  data?: Record<`data-${string}`, string>  // what something outside finds the row by
  expansion?: SidebarMenuExpansion                     // required with children
  title?: string
  testId?: string
}

type SidebarMenuChildren =
  | { status: 'ready'; items: SidebarMenuItem[];
      more?: { label: string; onPress: () => void; busy?: boolean;
               ariaLabel?: string; testId?: string } }
  | { status: 'loading'; label: string }
  | { status: 'error'; message: string; retryLabel: string; onRetry: () => void }
```

An empty list is a `ready` list holding one `note`. The same `note` says
that a list was cut short, or that starting a conversation failed, beside
rows that still work.

`more` is the rest of a list cut short, one press away. It was a link to the
page that listed everything; since the Channels menu's conversations became
Tree's own list (2026-09-29, the
[navigation style plan](../done/2026-09-29-navigation-style-preference.md)) it is a
press that loads more of the same list in place — "Load more" — drawn as a
button in the same row and press classes, with `aria-disabled` while `busy`
so a keyboard reader keeps focus on it. Nothing links to "the rest" any more.

Identity (`leading`) may be a node because avatars are components with their
own loading. The component owns the box it sits in, so a label starts at the
same place whatever is drawn there.

A row with anything unread is drawn bold with its count, Threads included,
which the Channels menu draws at its ordinary weight today.

A folded group draws none of its rows, so its header says what they would
have: `header.unread` is the total waiting under it, drawn at the header's end
only while the group is folded. The Channels menu sets it on Starred, Projects,
Shared channels and Direct messages (`waitingIn`; Projects asks its projects,
because a project says its board and docs only while it is itself folded).
With Projects folded and seven messages unread in a project channel, the menu
used to show nothing at all.

### What opens, and who decides

Having children does not mean having a chevron.

```ts
type Labels = { expand: string; collapse: string }   // what the chevron is called

type SidebarMenuExpansion =
  | { mode: 'toggle'; labels: Labels; id?: string; startsExpanded?: boolean }
                           // chevron button; the reader decides
  | { mode: 'open' }       // always shown, no chevron
  | { mode: 'controlled'; expanded: boolean; labels?: Labels; onToggle?: () => void }
                           // the surface decides; a chevron only with onToggle
```

`id` names what is remembered where that is not the row: an agent's
conversations are open or closed wherever the agent is listed, in Starred or
in Direct messages. `startsExpanded` is how the row stands when nothing is
remembered of it.

| Today | Mode |
| --- | --- |
| A project, an agent's conversations, a project's Boards | `toggle` |
| A Starred project's channels | `open` |
| Clients › Inbox and Contacts section headers | group folds, both initially open; each press held while the menu is on screen |
| A Documents space: open only while it is the selected one | `controlled`, with chevron |
| A Documents folder: the row press opens it and toggles it | `toggle`; its `onSelect` also toggles |

Memory of what is open **does not move**. Each surface keeps the store it has
and hands the component a controller:

```ts
type SidebarMenuExpansionController = {
  // rows, folds, and group headers; `fallback` is how the thing starts
  isExpanded: (id: string, fallback: boolean) => boolean
  // `expanded` is how it stands at the press
  toggle: (id: string, expanded: boolean) => void
}
```

So the rules the surfaces wrote on purpose stay where they are: arriving in
a project opens it once and a collapse afterwards sticks; a channel just
created opens its project; boards start open because that list is the only
way to a second board; Starred's collapse is shared by Channels and
Projects. Unifying the stores is a separate piece of work with its own
rules for accounts, pruning and legacy values. It is not part of this plan.

### Children that load later

```ts
type SidebarMenuBranch<P = unknown> = {
  adapter: SidebarBranchAdapter<P>
  params: P
}

type SidebarBranchAdapter<P> = (props: {
  params: P
  children: (state: SidebarMenuChildren) => ReactNode
}) => ReactNode
```

An adapter is a small named component in the surface's own folder. It calls
its hooks unconditionally, maps the result to `SidebarMenuChildren`, and
calls `children(state)`. It draws nothing itself.

- It is mounted only while its row is open, so it fetches on open. The query
  cache outlives a collapse; state held inside the branch does not, which is
  what happens today.
- Because it is a component and not a hook passed as data, a row that gains
  a branch, loses one, or swaps one is a remount, never a change of hook
  order.
- Rows are keyed by `id`. An id is stable for as long as the thing it names
  exists.

The existing reads stay as they are. An agent's conversations are an
infinite query, which `useQueries` cannot run; the sidebar (in Tree) reads
pages of fifteen and the DM's column (in Classic) pages of thirty, under
different cache keys.

A value on a row that loads by itself (a Clients team's open count) is
resolved in the surface's model hook with `useQueries`.

### The row

A row is a container that is not itself pressable, holding sibling controls
in this order:

```text
[ disclosure ] [ link or button: leading · label · hint · count · unread · badge · trailing ] [ star ] [ actions ] [ ⋯ ]
```

- No control sits inside another. Documents' tree rows stop being one button
  that also toggles; Channels' stars stop being a `span` inside the row's
  button.
- `to` draws an `<a>` through the router with `replace` when asked;
  `onSelect` draws a `<button>` and receives the event, so Documents keeps
  its modifier clicks and the desktop shell's double-click to open. A
  surface keeps the element it has today: Channels rows stay buttons (a DM's
  press resolves its latest conversation before navigating), Projects rows
  stay links.
- `prewarm` is wired to the existing helper on pointer down, touch start and
  focus.
- `aria-current="page"` on a `current` row only; an `ancestor` row gets the
  softer fill and no `aria-current`.
- The disclosure is a `<button>` with `aria-expanded`, `aria-controls` and a
  label naming the row. The star and the "⋯" are buttons with names, reached
  by Tab, showing the ordinary focus ring.
- Starred rows omit the inline star: the section already names that state.
  Their star action lives in the row’s “⋯” menu, alongside any project actions.
  A channel inherited from a starred project keeps its own actual star state.
  Rows outside Starred retain their inline Star control.
- Loading and error states are announced (`role="status"`, `role="alert"`).
- The menu is a navigation list with disclosures. It does not take
  `role="tree"`: that role promises arrow-key behaviour this component does
  not provide.

### The "⋯" menu

`components/overlays/Popover.tsx` with `role="menu"`. The component owns which
row's menu is open, one at a time. It closes on a press of any item, on
navigation, and when the surface calls `closeMenus()` on the component's
handle — the shell does this today from six places by clearing its lifted
`sidebarMenu` state. On a phone, Back closes the open menu. That is new, and
it is what every other menu in the admin does.

### The spec

Channels' tree rows are the spec. Where two menus are a pixel apart the
larger value is taken: 14px type over 13px, a 30px header over 29px.

| Part | Desktop | Native shell |
| --- | --- | --- |
| Scroller padding | 14px 16px 14px 4px | same, plus the shell's clearances |
| Section header | 30px, 12px/600 uppercase, 0.04em, `--tx3` | 38px, 14px/600 |
| Section "+" | 22 × 22, r6, 14px glyph | 28 × 28, r8 |
| Row, first level | 32px, 14px, r8 | 38px |
| Row, nested | 30px, 14px, r8; one that has children 32px | 38px |
| Leading box | 20 × 20; an icon is 16px centred in it | 22 × 22; an icon is 20px |
| Disclosure button | 22 × 22, r5, `--overlay-weak` on hover and press, 10px chevron | 32 × 32 |
| Guide line | 1px `--sep`, under the chevron's centre; 2px between rows | same |
| Selected, ancestor | `--sb-active` at 20%, at 10% | same |
| Unread | 700, `--tx`, 16px accent count | same |

**Where things stand in a row**, in pixels from the row's own left edge:

| List | Disclosure | Leading | Label |
| --- | --- | --- | --- |
| Rows under no header, none of which opens (Threads) | — | — | 10 |
| First level of a section | 12 to 34 | 40 to 60 | 68 |
| Nested, some row in the list opens | 4 to 26 | 32 to 52 | 60 |
| Nested, no row in the list opens | — | 12 to 32 | 40 |

- A nested list's guide line stands 1px right of its parent's disclosure
  centre, and its rows begin 8px right of the line. Under a first-level row
  that is 32px in from the parent's edge, as in Channels today; under a
  nested row, 24px.
- A child's picture or glyph stands 4px right of its parent's, as a
  project's channels do in Channels today.
- The disclosure's centre is 23px from the row's edge, where the Channels
  project chevron's is today. The button is a real 22px box, not a painted
  overflow, so its hit area and focus ring are its own.
- 6px separate the button from the picture beside it. Today 8px separate
  the bare chevron from it, which would leave a hover fill 2px from the
  picture.
- The slot is reserved by the **list**, not the row. A section's first level
  always reserves it, as Channels' shared channels in effect do today.
  Nested lists reserve it only when one of their rows can open, so a
  project's channels and an agent's conversations keep their position.
- The leading box is reserved by the list in the same way: if any row has
  one, all do.
- The native shell's numbers are calculated, not yet seen. Step 2's
  screenshots settle them before any surface moves.

### Icons

The menus alone draw from five sources. The chevron is a hand-drawn SVG in
`SidebarTree.tsx` and FontAwesome in the conversation folds. The lock is
FontAwesome. A project's section icons are lucide. Admin's and Clients' are
hand-drawn in `nav-icons.tsx`. The gear is lucide in Projects and hand-drawn
in Channels. The "+", "⋯" and the star are SVGs in one menu and text
characters in another.

Across `admin/src`: FontAwesome is imported in 92 files, lucide in 29, and 55
files hold 83 inline `<svg>` elements.

One library, `admin/src/components/primitives/icons/`:

- `<Icon name="…" />` with a closed union of names. A mark shared by many
  places keeps the plain word for what it shows (`plus`, `folder`,
  `checklist`); a mark that belongs to one destination is named for it
  (`announcements`, `mailboxes`). Knowledge already had such a vocabulary of
  some seventy names; the library is that vocabulary moved down a layer and
  added to, so nothing is named twice. A surface that picks an icon from data
  — a project's sections, a file's family, a tool's category — maps its own
  value to a name.
- One drawing source behind it: lucide, pinned by version. None of the
  thirty-four marks `nav-icons.tsx` draws by hand is a copy of a lucide
  drawing, so each changes a little; `test:e2e:icon-library` writes a sheet
  of every mark as it is now beside the library's. A mark lucide lacks is
  drawn on the same grid and registered under a name like any other.
- One line, 1.2px on screen, at every size. That is the design system's 1.8
  stroke on a 24 × 24 grid at 16px, and holding the line rather than the
  stroke keeps a 10px chevron from thinning beside a 16px mark.
- Four sizes by name: 10, 14, 16 and 20px. 16px is the menu's, centred in the
  leading box.
- It covers navigation and action marks only. Outside it, as the standard
  says: people, agents, project pictures, chosen emoji, provider and brand
  marks, and artwork that is not an icon.
- The ratchet is `admin/test/icon-library.test.ts`. It is enforced by
  directory, starting with `components/primitives` and
  `layouts/admin-shell`: a file there that imports lucide or FontAwesome's
  solid or regular set, or holds an inline `<svg>`, must be on a list that
  only shrinks. A directory is added when its area has moved over.
  `packages/sign-in-surface` is a separate package and is left alone.

The library ships with the names the menus need; the rest of the admin moves
over area by area afterwards and does not hold the menu up.

### What each surface sees

Each surface uses the shared row geometry and its own menu model.

| Surface | Visible change |
| --- | --- |
| Channels | The chevron becomes a 22px button. Pictures grow to 20px. Direct messages take the 14px, r8 rows. Projects, shared channels and Direct messages, which start at three different places today, line up. One row height per level on a phone. |
| Projects | Uppercase headers. Project rows 13 → 14px. Long board names get width back. The chevron keeps its size and takes the Channels position. |
| Admin, Your settings | Uppercase headers, 14px rows, r8. Your settings' title is a header that does not collapse. |
| Clients | Uppercase Inbox and Contacts section headers with chevrons and a Contacts plus. Dashboard, Channels and the settings destinations are 14px rows, r8. |
| Documents | The chevron becomes a button of its own beside the row; pressing the row still opens and toggles a folder. Pictures stay 20px; file glyphs go from 15px to 16px. |

Where a label starts, in pixels from the column's left edge:

| Row | Today | After |
| --- | --- | --- |
| Channels: a project | 63 | 72 |
| Channels: a project's channel | 66 | 76 |
| Channels: a shared channel | 55 | 72 |
| Channels: a Direct message | 57 | 72 |
| Channels: an agent's conversation | 68 | 76 |
| Projects: a project | 88 | 72 |
| Projects: a section | 100 | 96 |
| Projects: a board | 124 | 100 |
| Admin, Your settings: a page | 51 | 72 |
| Clients: Dashboard, Inbox, Contacts | 59 | 72 |
| Clients: a row under Inbox | 82 | 76 |
| Documents: a root row | 54 | 72 |
| Documents: a row inside a space | 90 | 96 |

Channels' own labels move right by 8 to 17px. A project's moves 9px: 5px
for the 20px picture and 4px for the space around the button. The larger
moves are the three first-level positions becoming one.

### Contracts that must survive

- **The frame.** The component draws the `<aside>` with the literal class
  list the surfaces use now, `bg-[color:var(--sb)]` included: the default
  theme's chrome rule matches `aside[class~='bg-[color:var(--sb)]']`, and
  focus mode is scoped against it. The Documents `pane` keeps
  `.knowledge-sidebar-tree-panel`, which that rule names separately, and
  stays inside its Finder pane.
- **The scroller.** Exactly one element per menu carries
  `.admin-sidebar-scroll` and `data-phone-root-scroll`. Installed phone
  shells clear their tab bar and creation control through the class
  (`mobile/src/lib/webview-inject.test.ts`), and the phone navigation layer
  finds pull-to-refresh's scroller through the attribute.
  `.touch-sidebar` stays on the frame.
- **Channels only.** `.admin-sidebar-nav` stays on its frame
  (`NATIVE_LIST_SURFACE_SELECTOR`), the list-surface event is still sent on
  mount in the native shell, and `scrollKey` keeps
  `useScrollMemory('sidebar:channel-list')`.
- **Focus mode.** A row with something unread is drawn at its ordinary
  weight and without its count: `.focus-mode
  .sidebar-menu-row[data-unread='true']` and `.focus-mode
  .sidebar-unread-count`.
- **Browser suites.** A row's link or button says so
  (`[data-menu-part="link"]`), and keeps the element it had: a Channels row
  is a button, a Projects row a link. `admin/e2e/navigation/lib/page.mjs`
  finds a Channels row by `button[data-menu-part="link"]`.
  `agent-conversations`, `project-usability`, `knowledge-tree-ux` and
  `read-cache` rely on test ids, the ids a list is found by and Finder's
  `data-finder-*` attributes, which the Documents tree's rows carry.
- **Unit tests that read source.** `chat-sidebar-navigation`,
  `native-touch-navigation`, `projects-sidebar-boards`,
  `project-channel-parity`, `knowledge-finder-tree`, `a11y-navigation` and
  `unread-messages-inbox` pin CSS text or component source, and move with
  what they pin.

## Order of work

Each step is its own pull request, and updates the standards it changes in
the same pull request.

1. The icon library with the names the menus need, and its gate test.
2. The component, its stylesheet block and a fixture suite. The fixture
   draws every item kind, every expansion mode and every child state —
   including a conversation branch and a Documents branch through real
   adapters over stubbed reads — at 1280 and 390px and in the touch shell.
   It asserts row height, label position, the disclosure's box and centre,
   that no control is nested in another, and Tab order. Its screenshots are
   looked at before step 3. No surface changes.
3. Channels. The reference, and the one with the hardest rows.
4. Projects.
5. Admin and Your settings.
6. Clients.
7. Documents tree.
8. Move the browser suites from `.admin-sb-item` to what a row says about
   itself, then remove the old classes and wrappers.

All eight are done.

Each surface's step runs that surface's existing journeys as well as the
fixture: cold links, Back and forward, collapse and reopen, pending, error
and retry, focus mode, and scrolling on a phone root.

### Before and after

`admin/e2e/sidebar-menus/` draws all six menus from one fixture organisation
— the real admin over answered HTTP — on a desktop, on a phone and in the
phone shell, and writes for each a picture of the menu alone and its outline:
every header, row, heading and note in order, with its depth, its state, what
is open and which controls it carries.

Every step from 3 to 7 captures the menus before its change and after it, and
compares the two. The comparison fails when what a menu holds has changed and
reports, row by row, where a label and a height moved and whether a name that
was cut short now fits. Its side-by-side pictures go in the step's pull
request. A menu the component draws says what it holds through `data-menu-*`
attributes, so the same outline is read from both.

The rest of the admin's icons move to the library in pull requests of their
own, by area, outside this sequence.

Builds, servers and browser suites run on Minis.

## Decisions

Settled by Ondrej, 2026-09-28:

1. A one-pixel difference is resolved upward. Direct messages therefore take
   the 14px, r8 tree rows.
2. Pictures are 20px, as in Documents.
3. Icons come from one library.
4. Nested rows carry the guide line in every menu. It is part of why Channels
   is the target.
5. An agent's chevron is the Projects button, further left than Projects
   has it: in the one slot every first-level row shares. It therefore lines
   up with a project's chevron.
6. The leading box is Documents' 20px, which also suits touch. Pictures fill
   it; an icon is 16px centred in it, as in Documents. In the native shell
   the box is 22px and an icon is 20px, because a finger is what presses it.
7. Lucide is the library's one drawing source, provided every mark the menus
   draw today has a place in it. A mark lucide lacks keeps its present
   drawing, registered under a name. Step 1 delivers a sheet showing each
   mark as it is now beside what the library draws.
8. Nothing is pinned to the foot of a menu. Clients' Channels and other
   settings destinations follow Contacts, and the model has no footer.
9. Clients has no title: the tab above it already says Clients. Its
   Dashboard and Channels are ordinary destinations with their own marks.
   Inbox and Contacts are uppercase section headers that only fold their lists,
   with a separate Contacts plus opening the shared creation dialog. Both
   start open on every route, so a reader can have both lists open at once; a
   press closes only its own and holds while the menu is on screen
   (`useClientsMenuExpansion`). Until 2026-09-29 only the section the route
   belonged to was open, and opening Contacts closed Inbox.
10. The Projects menu lists the projects under a "Projects" title that does
    not fold, as Channels does, so the rows keep Channels' room. "New
    project" is a row after "Browse all projects".
11. A row with nothing under it, in a list whose rows carry a mark, draws its
    mark in the chevron's column, centred where a sibling's chevron stands:
    Latest beside My Documents, a project's Overview beside its Boards, a
    person beside an agent. No row starts after an empty chevron column
    (`data-lead-in-slot` on the row; `--slot-pad` on the list), and the
    component fixture measures it.
12. In Tree view a project's Docs tab draws no tree of its own: a second
    navy column beside the Projects menu was a second menu. The project's
    documents are rows under its Docs row, drawn by the Documents tree's own
    `documentsTreePages`. The tab publishes them
    (`knowledge/finder/project-documents-menu.ts`) and keeps what is open
    among the folders while it is on screen; Docs' own chevron is remembered
    beside Boards'.

## Review record

Codex Astra (`gpt-6-astra`) and kimix (`k3`) reviewed the first version,
read-only, from one brief. Both would not build from it as written and both
confirmed the diagnosis. Every finding below was checked against the code
before it was accepted or rejected.

Accepted, and now in the plan:

| Finding | Raised by |
| --- | --- |
| Children do not imply a chevron: Starred, Clients and Documents each open differently | both |
| A hook passed as row data has no safe lifecycle; adapters replace it | both |
| "A selected descendant is open" would undo a collapse; the stores stay where they are | both |
| A slot reserved on every row would move Threads and leaf rows | both |
| The 32px touch target overlapped the picture; the overflow trick was not a real target | Astra |
| The component cannot live in `primitives` under the layer gate | Astra |
| Rows need `disabled`, `title`, `testId`, the click event, and notes beside populated lists | both |
| Collapsible nested headers with a "3+" count (the folds) had no item kind | kimix |
| A button inside Documents' row button would be invalid; the row becomes a shell | both |
| The "⋯" is a `Popover`; who owns its open state and what Back does | both |
| Accessibility obligations were not stated | both |
| Contracts missed: the theme's `aside` selector, scroll memory, the native list event, `button.admin-sb-item`, prewarm, source-pinning tests | both |
| The icon rule would have banned brand marks and artwork; lucide's stroke is 2 by default | both |
| Step 8 removed classes the contracts kept; moving suites to test ids is now a step | kimix |
| The sidebar and the DM column do not share a cache entry (pages of 5 and 30) | Astra |
| Documents folders are 32px at every depth; `SidebarTreeLeading` owns geometry; the open-state inventory was short | both |
| The menus need about sixty icon names, not twenty-five; none of the hand-drawn ones is a lucide copy | own check |

Rejected:

| Finding | Why |
| --- | --- |
| kimix: a Projects row is 28px, not 30px | 28px is its `min-height`. It holds a 22px button inside 4px of padding each side and renders at 30px. The table now says sizes are rendered. |
| kimix: the Projects "+" is 24 × 24, not 21 × 24 | 24px is its declared width. The header beside it is `width: 100%` and squeezes it to 21px. The table now says so. |
| kimix: the conversations query shares its key with the DM column | It repeated the first version's error. `agentKeys.roomConversations` includes the page size, and `agent-conversations-column.test.ts` asserts the two keys differ. |
| kimix: `packages/sign-in-surface` imports lucide | It imports FontAwesome only. Its conclusion, that the package stays outside the library, stands. |
| kimix: branches as a closed list of kinds the component interprets | It would make the menu import every domain's reads. Adapters keep them in the surface. |
| Astra: the agent chevron must stay where it is | Put to Ondrej, who chose the shared slot (decision 5). |

Clients' Lifecycle fold opts into `indentChildren` so its stage rows use the
shared nested-list gutter and guide. Other folds retain their existing layout.
Clients persists Inbox, Contacts and Lifecycle independently through the
cookie-backed expansion controller, including both open and closed choices.
