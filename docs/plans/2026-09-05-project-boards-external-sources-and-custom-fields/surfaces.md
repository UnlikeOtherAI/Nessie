# Surfaces

Part of [the project boards design](overview.md).

## 6. Surfaces (D)

### 6.1 Owning surface and doorways

| Capability | Owning surface | In-context doorways |
|---|---|---|
| Boards | `/projects/:id/board?board=<boardId>` — `BoardSwitcher` (`TabBar`, `role="tablist"`) in `ProjectPageHeader`'s `tabs` slot | header overflow **New board…**, **Board settings…**; Overview → Work section lists every board (`Board · Dev board · Jira board`) instead of one link |
| Columns | `/projects/:id/settings?section=boards&board=<id>` (`BoardsSettingsSection`) | column header menu **Edit columns** (administrators) |
| Tickets | the board (`/projects/:id/board?board=<boardId>`) | board **New task**; the shell's **Create → Ticket** (web rail and the native sheet), offered to anyone with a project: `TaskDialog` without a project asks for the project and — when it has several — the board, offers that board's labels and the project's fields, creates on that board, remembers the choice per person and organisation on the device (`nessie.ticketDestination.<org>.<user>`), and toasts a doorway to the new ticket |
| Custom fields | `/projects/:id/settings?section=fields` (`FieldsSettingsSection`) | `TaskDialog` Fields section → **Manage fields…** (administrators); card chips |
| Sources | `/projects/:id/settings?section=sources[&source=<id>]` (`SourcesSettingsSection`, `SourceMappingPanel`) | board empty state **Connect a source**; header overflow **Connect a source…**; the board header's **Configure** menu, whose first row on a remote board is the source's Sync row — freshness sentence as its sub-line, and when the health state names a remedy the press is the doorway to it; the bell (`board_source_health`) → the source with its remedy; `/apps/:slug` **Use as a project board source**; Overview → Work section line *"Jira needs reconnecting →"* |
| Connections | `/settings/connections` → *Project tools* group | Sources section **Connect** (creates or reuses the caller's connection) |

### 6.2 The Board tab with N boards

`ProjectView` passes `tabs={<BoardSwitcher projectId boards />}` to
`ProjectPageHeader` when `tab === 'board'`. `BoardSwitcher` is the shared
`TabBar` with one item per board in `position` order, driven by
`useTabParam('board', boardIds, defaultBoardId)` — linkable, refresh-safe,
never a history entry; an unknown or absent `?board=` reads as the default
board, so an old bookmark degrades to the board the project opens on. The
host/param table in `docs/navigation/page-types-and-motion.md` §1 and
`admin/test/tab-param.test.ts` gain the row:

| host | param | values |
| a project board (`ProjectBoardTab`) | `board` | one per board of the project (default: the project's default board) |

In the board header's **Configure** menu, when the project has sources: one
leading row per source — **Sync** (or **Sync \<name\>** when there are
several) with the source's sentence as a muted sub-line:
`Jira PROJ · synced 2 min ago`, or the health state's remedy verb in its
place. The press syncs, or navigates to the source's settings page when a
remedy is named; somebody who cannot administer the project reads the same
sentence as a non-interactive footnote row instead. It answers "is what I am
looking at current?", which is the decision a person makes before dragging.
(It was a `SourceStatusStrip` pill row on the board itself until the menu
gained row details; the board now gives its vertical space to the columns.)

Beside the strip: `BoardAssigneeFilter`, narrowing the board to one person —
*All assignees*, *My issues*, *Unassigned*, every assignable colleague, and a
separate **Not in Nessie** group holding the provider people a mirrored card
names that no identity link resolves. They are grouped apart and labelled with
their provider for the reason §6.4 keeps their pill outlined: nobody here
answers to that name, and listing them among colleagues would claim otherwise.

The filter is a **view over the board, not part of it**. It lives in
`?assignee=` beside `?board=` — a reload keeps it and a narrowed board is a
link — while `Board.filter` stays the board's shared definition. Saving *My
issues* into that filter would narrow the project's board for everybody, which
is the opposite of what the person asking for it wants. It is a closed
vocabulary rather than a user id (`user:`/`remote:`) because an unmapped person
has no user id to key on, and their display name is not an identity: two Linear
members can share one.

`KanbanBoard` is unchanged in shape: it receives the board's columns and
`BoardTaskRecord[]` (already placed by the server) and only groups by
`columnId`. `placeTask` and `statusToCategory` leave `kanban-config.ts`.

### 6.3 Settings

`ProjectSettingsPage` (297 lines today) becomes a host of three sections
selected by `useTabParam('section', ['boards','fields','sources'], 'boards')`
rendered as a `TabBar` at the top of the `PageBody`, each section its own file:

- `admin/src/pages/project/settings/BoardsSettingsSection.tsx` — a `RowList`
  of boards (name, style pill, default marker, column count; **Delete** refuses
  the last board and asks which board becomes default when deleting the
  default); **New board** opens `BoardCreateDialog` (`Dialog`: name, style,
  *Start with the default columns* / *Copy columns from …*). Selecting a row
  (`?board=`) shows the board's name, style, filter (`sources` choice +
  optional field/option narrowing) and `BoardColumnsEditor` — the existing
  `ColumnRow` UI moved here, each row gaining the **Shows external states…**
  multi-select when a source exists.
- `FieldsSettingsSection.tsx` — definitions as rows (name, type, *Show on
  card* toggle, options editor for select types, delete with the
  `FIELD_IN_USE_BY_SOURCE` refusal in words); **Add field** row.
- `SourcesSettingsSection.tsx` — connected sources as rows (provider glyph,
  name, health pill + remedy button, freshness, write-mode pill); **Connect a
  source** opens `ConnectSourceDialog`: provider picker (registered providers
  only) → OAuth in a popup on `split` / full-page redirect on `single` (the
  comms flow) → container picker from `listContainers` → attach. Selecting a
  row (`?source=`) renders `SourceMappingPanel.tsx`: **States**, **Fields**,
  **People** tables (§5.8), **Write mode** as a `TabBar` radiogroup with the
  copy *"Read only: Jira decides. Read & write: moving a card here moves it in
  Jira, under <owner>'s account."*, **Sync now**, **Pause / Resume**,
  **Remove** (`ConfirmDialog`: *"Its tickets stay on the board as ordinary
  tasks and stop updating."*).

Non-administrators see the sections read-only with the existing sentence
("Only project administrators can change …").

### 6.4 Cards and the dialog

- **External item on a card**: where the project pill sits today, an
  `ExternalKeyPill` — provider glyph (Font Awesome brand set through the shared
  icon primitive) + `PROJ-123`; click opens `externalUrl` in a new tab with
  `noopener`, `stopPropagation` so the dialog does not also open. An unmapped
  assignee renders as a muted `J. Doe · Jira` pill in place of the assignee
  pill. Field chips per §4.5.
- **`TaskDialog`**: a `Notice` at the top of an external task — *Linked to
  Jira PROJ-123 · synced 2 min ago · Open in Jira*; in `read_only` the
  source-owned controls are disabled with a `FieldLabel` hint *Owned by Jira*
  (the scoped-settings rule: greyed and named, never hidden). `TaskFieldsSection`
  per §4.5.

### 6.5 Empty states and copy

| Where | Copy | Action |
|---|---|---|
| Board with no columns | *This board has no columns yet.* | **Add columns** → settings |
| Board whose filter matches nothing (native) | *Nothing on this board. New tasks appear in the first column.* | **New task** |
| Source board, first sync running | *Bringing in Jira PROJ — first sync running.* | — (pill shows progress) |
| Source board, synced, nothing matches | *Connected to Jira PROJ. No issues match this board's columns yet.* | **Board settings** |
| Sources section, none | *Connect Jira, Linear, Trello or GitHub to bring their work onto this project's boards.* | **Connect a source** |
| Sources section, no provider registered on this deployment | *No project tools are configured on this deployment. An operator sets `NESSIE_BOARD_*` to enable one.* | — |
| Fields section, none | *No custom fields. Add one to track anything a task needs beyond title, priority and deadline.* | **Add field** |

Never used: "integration", "sync engine", "data source" as user-facing nouns —
the product says **source**, **board**, **field**, **connection**.

### 6.6 The App Store and the plugin manifest

Each provider gets a first-party manifest in
`api/src/services/integration-plugin-manifests/board-sources.ts` with two
install entries: the existing `remote_mcp_oauth` (Linear, Atlassian, GitHub —
"for agents in conversation") and `native_data_source` — *"Connect from a
project's Settings → Sources; work appears on the project's boards"*. Trello,
which has no MCP row, gets a first-party `McpCatalogEntry` with
`distribution: builtin` and no transport, so `/apps` lists it as one app like
the rest (app-store.md: one row is one app, never a second catalogue).
`IntegratedProduct` rows are seeded with `category: project_management`,
`defaultInstallState: native`, linked by `mcpCatalogEntryId`.

`AppDetailPage` gains one action, **Use as a project board source**, when the
detail response carries `setupSurface: { kind: 'project_sources', provider }`
— decided **server-side** in `app-store-detail.ts` from the manifest's install
modes and the registry (the store reads a decision). It opens a project picker
(`Popover`, the caller's administrable projects) and navigates to
`/projects/:id/settings?section=sources&connect=<provider>`, an intent the
section consumes once (`useConsumedIntent`, as `?connect=true` on the app page
does). The same `setupSurface` shape is the "configure in settings" affordance
the scoped-settings plan recorded as not done for Browserbase; it lands here
with one consumer and Browserbase can adopt it.

A new `ProductSurface` type is deliberately **not** added: the Sources picker
reads the env-driven registry, and the app page reads the manifest it already
has. A surface type would have been a third statement of the same fact.

### 6.7 Phone

- The switcher scrolls its own track inside the header (`TabBar` never calls
  `scrollIntoView`); `KanbanBoard`'s existing column paging handles narrow
  viewports; the Configure menu holds the source rows on every viewport, so
  nothing wraps.
- Settings sections stack; the mapping tables become one row per state with
  the picker below the name (`RowList` already does this).
- Source connect on `single` is a full-page redirect through the same
  server-authored OAuth state; the callback page is the constant HTML page
  that posts to its opener on `split` and navigates back to
  `?section=sources` on `single` — the app-store callback rule, never a
  caller-supplied return URL.
- New navigation case `admin/e2e/navigation/cases/phone-board-switch.mjs`,
  modelled on `phone-tab-switch.mjs`: switching `?board=` animates no
  navigation layer and moves neither region; registered in `cases/index.mjs`.
  `phone-push`, `phone-back` and `phone-cold-start` are unaffected because
  the project's route pattern does not change.

### 6.8 Navigation registrations

- `surfaces.ts` and `prewarm.ts`: the project pattern is unchanged; prewarm
  fetches `GET /api/projects/:id/boards` instead of `/board`.
- `assignee` on the board tab is a plain search param, not a `useTabParam`
  row: its values are an open set (one per person, plus the provider people a
  card names), where `useTabParam` takes a closed list it can fall back within.
  `parseAssigneeFilter` does that job instead — an unknown or stale value reads
  as *All assignees*, so an old link degrades to the whole board.
- `useTabParam` rows: `board` on the board tab, `section` and `source` on
  settings (`source` is a selection inside a section, the `agentTab` precedent
  for a named param).
- Every dialog here is `Dialog`/`ConfirmDialog` on `useOverlay`; the project
  picker is `Popover`; nothing new is added to the allowlists.
