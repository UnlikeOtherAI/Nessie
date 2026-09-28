# One sidebar menu component

Status: review and proposal, 2026-09-28. Nothing here is built yet.

## Goal

Channels, Projects, Admin, Your settings, Clients and the Documents tree each
draw a menu. They share class names and look alike, but no two are the same.
The goal is one component that a surface hands **data** to and that alone
decides how a row is drawn:

- The look is the Channels menu's.
- Every surface keeps its own structure — its sections, its rows, its nesting.
  Only spacing, type and controls become common.
- The one thing taken from Projects is the disclosure button: a 22 × 22
  rounded target with a hover fill. It stands where the Channels chevron
  stands today.
- Children may arrive later than their parent (an agent's conversations, a
  project's boards, a folder's documents).
- Where two menus differ by a pixel, the larger value wins.
- Identity tiles and glyphs sit in a 20px box, as in Documents.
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
`SidebarNavLink`, `SidebarEmptyNote` — but they are wrappers that emit class
names. None of them owns geometry.

### Measured

Real stylesheet, default theme, a 260px column. Positions are pixels from the
column's left edge; a row is `font size, height, corner radius`.

| | Channels | Projects | Admin, Your settings | Clients | Documents |
| --- | --- | --- | --- | --- | --- |
| Section header | 12px/600 uppercase, 30px | 13px/400 sentence case, 29px | as Projects | 12px/600 uppercase, 28px, not a header element | 12px/600 uppercase, 30px |
| Top-level row | 14px, 32px, r8 | 13px, 30px, r5 | 13px, 28px, r5 | 13px, 28px, r5 | 14px, 32px, r8 |
| Child row | 14px, 30px, r8 | 14px, 30px, r8 | — | 13px, 28px, r5 | 14px, 30px, r8 |
| Row's left edge, right gap | 4, 17 | 8, 9 | 8, 9 | 16, 17 | 10, 10 |
| Label starts at | project 63, channel 66 | project 88, section 100, board 124 | 51 | 59 | root 54, child 90 |
| Guide line beside children | yes | yes | — | no | yes |
| Disclosure control | 10 × 10, no hover | 22 × 22, r5, hover fill | — | none | none, the row toggles |
| Section "+" | 22 × 22, drawn glyph | 21 × 24, text "+" | — | — | — |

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
6. **Six ways to remember what is open.** Three cookie families
   (`collapsedProjectIds`, `projectsNavExpandedIds` and
   `projectsNavCollapsedBoardIds`, `adminNavCollapsed-*`), one
   `localStorage` key for agent conversations, shell state for the Channels
   sections, component state in Documents that a reload forgets, and Clients
   deriving it from the route.
7. **Row furniture is copied.** The star toggle is written out ten times, the
   unread badge twice, the project "⋯" menu twice with different markup and
   icons. Both menus are hand-built portals, where the design system names
   `Popover` for menus.
8. **Keyboard gaps.** The star is a `span` with a click handler inside the
   row's button. The Channels "⋯" is a `span role="button"` with no key
   handler.

## Proposal

### One component, fed data

`admin/src/components/primitives/SidebarMenu/`. A surface builds a model and
renders `<SidebarMenu model={…} />`. No surface writes a sidebar class name;
the stylesheet has one `.sidebar-menu` block and nothing scoped by ancestor.

```ts
type SidebarMenuModel = {
  id: 'channels' | 'projects' | 'admin' | 'settings' | 'clients' | 'documents'
  label: string                     // names the <nav>
  groups: SidebarMenuGroup[]
  footer?: SidebarMenuGroup[]       // pinned to the bottom: Clients › Settings
}

type SidebarMenuGroup = {
  id: string
  header?: {                        // absent: rows with no header (Threads)
    label: string
    icon?: ReactNode                // Starred's star
    collapsible?: boolean           // false: a title — Your settings, Clients
    startsCollapsed?: boolean
    action?: SidebarMenuAction      // the "+"
  }
  items: SidebarMenuChildren
}

type SidebarMenuItem =
  | SidebarMenuRow
  | { kind: 'heading'; id: string; label: string }        // Clients: Teams, Accounts
  | { kind: 'field'; id: string; render: () => ReactNode } // Documents: new folder

type SidebarMenuRow = {
  kind: 'row'
  id: string
  label: string
  labelNode?: ReactNode             // group DM participants, middle-truncated file names
  hint?: string                     // "you"
  leading?: ReactNode               // avatar, glyph or icon; the component owns the box
  to?: string
  replace?: boolean
  onSelect?: () => void
  selection?: 'current' | 'ancestor'
  tone?: 'default' | 'quiet'        // quiet: New conversation, Browse all projects
  unread?: number
  count?: { value: number; label: string }
  badge?: { count: number; label?: string; testId?: string }
  trailing?: ReactNode              // draft pill, status emoji, spinner
  star?: { starred: boolean; label: string; onToggle: () => void }
  actions?: SidebarMenuAction[]     // inline, at the row's end: new board
  menu?: { label: string; items: SidebarMenuAction[] }   // the "⋯"
  children?: SidebarMenuChildren | SidebarMenuBranch     // present: the row expands
  startsExpanded?: boolean
}

type SidebarMenuChildren =
  | { status: 'ready'; items: SidebarMenuItem[]; emptyNote?: string; more?: { label: string; to: string } }
  | { status: 'loading'; label: string }
  | { status: 'error'; message: string; retryLabel: string; onRetry: () => void }
```

Identity (`leading`) stays a node because avatars are components with their
own loading. The component owns the box it sits in, so a label starts at the
same place whatever is drawn there.

### Children that load later

```ts
type SidebarMenuBranch<P = unknown> = {
  params: P
  // A hook. The component calls it from the row's own instance.
  useChildren: (params: P, state: { expanded: boolean }) => SidebarMenuChildren
}
```

A branch is a hook that returns data. It receives `expanded`, so it fetches
only once the row is opened, and it returns one of the three states above, so
loading, failure with retry, and empty are drawn the same everywhere.

This shape rather than fetching at the surface, because the existing reads are
not uniform: an agent's conversations are an infinite query that shares its
cache entry with the DM's own column, and `useQueries` cannot run one. A
branch hook wraps `useAgentConversations`, `useProjectBoards` and the
Documents page read as they are.

A value on a row that loads by itself (a Clients team's open count) is
resolved in the surface's model hook with `useQueries`; it is an ordinary
query.

### What is open

`useSidebarMenuState(menuId)` is the single store: one `localStorage` entry
per menu, ids pruned when their rows go. The component applies the rules each
surface now writes by hand:

- a row whose descendant is selected is open;
- `startsExpanded` / `startsCollapsed` apply until the reader toggles;
- the surface may call `expand(id)` — a channel just created opens its project.

Documents keeps its behaviour of a folder row opening and toggling on the
same press by calling `toggle(id)` from `onSelect`.

### The spec

Channels' tree rows are the spec. Where two menus are a pixel apart the
larger value is taken: 14px type over 13px, a 30px header over 29px.

| Part | Desktop | Native shell |
| --- | --- | --- |
| Scroller padding | 14px 16px 14px 4px | same, plus the shell's clearances |
| Section header | 30px, 12px/600 uppercase, 0.04em, `--tx3` | 38px, 14px/600 |
| Section "+" | 22 × 22, r6, 14px glyph | 28 × 28, r8 |
| Row, first level | 32px, 14px, r8, padding 0 6px 0 18px | 38px |
| Row, nested | 30px, 14px, r8, padding 0 8px | 38px |
| Leading box | 20 × 20; a glyph is 16px centred in it | 22 × 22 |
| Nesting | 24px indent, 1px `--sep` guide, 7px to the row, 2px between rows | same |
| Selected, ancestor | `--sb-active` at 20%, at 10% | same |
| Unread | 700, `--tx`, 16px accent count | same |

The 20px box is Documents' size. Channels draws a project's picture at 15px
and a person's at 18px today, so a Channels label starts 5px further right
than it does now (68px from the column's edge rather than 63px).

**Disclosure button.** 22 × 22, r5, `--overlay-weak` on hover and press, the
10px chevron unchanged, centred where the Channels project chevron is centred
now (23px from the row's left edge). It keeps a 10px footprint in the row and
overflows it by 6px on each side, so the avatar and label do not move: 12px
of row remain to its left and 2px before the avatar. In the native shell the
target is 32 × 32 inside a 38px row. Every row reserves the slot, so rows
with and without children line up.

### Icons

The menus alone draw from five sources. The chevron is a hand-drawn SVG in
`SidebarTree.tsx` and FontAwesome in the conversation folds. The lock is
FontAwesome. A project's section icons are lucide. Admin's and Clients' are
hand-drawn in `nav-icons.tsx`. The gear is lucide in Projects and hand-drawn
in Channels. The "+", "⋯" and the star are SVGs in one menu and text
characters in another.

Across the admin: FontAwesome is imported in 92 files, lucide in 29, and 55
files hold 83 inline `<svg>` elements.

One library, `admin/src/components/primitives/icons/`:

- `<Icon name="…" />` with a closed union of names. A name says what the mark
  means (`disclosure`, `add`, `more`, `settings`, `star`, `lock`, `folder`,
  `document`, `board`, `inbox`), never which drawing it is.
- One drawing source behind it: lucide, pinned by version. Its 24 × 24 grid at
  a 1.8 stroke is what `docs/standards/design-system.md` already specifies for
  navigation and action marks. A mark lucide lacks is drawn on the same grid
  and registered under a name like any other.
- Rendered at 16px; the caller never sets a size in pixels, only a named
  step.
- Identity marks stay outside it, as the standard says: people, agents,
  project pictures, chosen emoji, and provider or brand marks.
- A lint ratchet: no new import of `lucide-react` or `@fortawesome/*`, and no
  new inline `<svg>`, outside the library. Existing uses sit in a baseline
  that may only shrink.

The menu needs about twenty-five names. The library ships with those first;
the rest of the admin moves over area by area afterwards and does not hold
the menu up.

### What each surface sees

Structure is untouched everywhere.

| Surface | Visible change |
| --- | --- |
| Channels | Bigger chevron target. Direct messages move to 14px, r8 rows. The agent chevron moves 8px right, into the common slot. One row height per level on a phone. |
| Projects | Uppercase headers. Project rows 13 → 14px. Labels start about 25px further left, so board names get the width back. Chevron keeps its size, takes the Channels position. |
| Admin, Your settings | Uppercase headers, 14px rows, r8. Your settings' title is a non-collapsible header. |
| Clients | 14px rows, r8. Inbox's children gain the guide line. Settings stays pinned to the bottom. |
| Documents | Almost none: it was styled to match. The chevron becomes a real button. |

### Contracts that must survive

- `.admin-sidebar-scroll`, `.touch-sidebar` and `data-phone-root-scroll` stay
  on the scroller. Installed phone shells clear their tab bar and creation
  control through them (`mobile/src/lib/webview-inject.test.ts`).
- `NATIVE_LIST_SURFACE_SELECTOR` (`.admin-sidebar-nav`) stays on the Channels
  root; the native creation control reads its colours.
- `admin/e2e/navigation/lib/page.mjs` and four suites select `.admin-sb-item`.
  The component keeps emitting it on rows until those move to test ids.
- Five unit tests pin CSS text in `styles.css` and move with the rules they
  pin.

## Order of work

Each step is its own pull request.

1. The icon library with the names the menus need, and its lint ratchet.
2. The component, its stylesheet block and a fixture suite that draws every
   row type at 1280 and 390px and in the touch shell, asserting row height,
   label position and the disclosure target's size and centre. No surface
   changes.
3. Channels. The reference: identical except for the changes listed above.
4. Projects.
5. Admin and Your settings.
6. Clients.
7. Documents tree.
8. Remove the old classes and wrappers, and add the "one sidebar menu" and
   "one icon library" rules to `docs/standards/design-system.md`.

The rest of the admin's icons move to the library in pull requests of their
own, by area, outside this sequence.

Builds, servers and browser suites run on Minis.

## Decisions

Settled by Ondrej, 2026-09-28:

1. A one-pixel difference is resolved upward. Direct messages therefore take
   the 14px, r8 tree rows.
2. The leading box is 20px, as in Documents.
3. Icons come from one library.
4. Nested rows carry the guide line in every menu. It is part of why Channels
   is the target, so Clients' nested rows gain it.

Taken here, open to change:

5. The agent chevron moves 8px right to the project chevron's position, so
   there is one slot.
6. Lucide is the library's one drawing source, rather than FontAwesome, which
   more files import today but whose free set is filled rather than outline.
