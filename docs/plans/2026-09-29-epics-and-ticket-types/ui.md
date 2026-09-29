# UI

Part of [epics and ticket types](overview.md).

## 5. UI

Paths below use two short forms: `kanban/` means
`admin/src/components/features/projects/kanban/` and `pp/` means
`admin/src/pages/project/`.

Three files these changes touch are near the `max-lines` ceiling. On
`origin/main` at 2026-09-29 their physical line counts are:

- `kanban/TaskDialog.tsx`: 575
- `pp/ProjectView.tsx`: 488
- `kanban/KanbanBoard.tsx`: 482

The lint counts code lines only (blanks and comments skipped), but the
direction holds: every new control is its own component, and these files gain
only the lines that place it. If the placing lines take `TaskDialog.tsx` over,
its right column moves out to `TaskDialogMeta.tsx` in a commit of its own
before the feature commit. That is a split along the seam the grid already
draws (`.task-dialog-meta`).

Main moves under this plan; the Done column's archive actions went into the
Configure menu the same day. So UI places are cited by symbol, not by line.

### 5.1 One type mark

`admin/src/components/shared/TaskTypeMark.tsx` is the only drawing of a type,
wherever one appears: cards, lines, list rows, the dialog, settings, filters and
search results.

- It is the type's icon at size 14 on a small rounded square, with the type's
  hex mixed into the surface tokens the way `LabelPill` mixes a label's. The
  hex is data (the label carve-out), and the mark reads in both themes because
  the glyph is drawn from `--tx` over the tint.
- The icon comes from `TASK_TYPE_ICON_MARKS: Record<TaskTypeIcon, IconName>`
  in the same folder. Missing drawings (`sparkles`, `zap`, `squareCheck`,
  `bookmark`, `wrench`, `trendingUp`, `circleHelp`, `shieldAlert`,
  `flaskConical`, `penTool`, `rocket`) are registered in
  `components/primitives/icons/registry.ts` the ordinary way.
- The type's name is the mark's accessible name and its tooltip. Colour is
  never the only signal: a Bug and a Feature differ in shape.
- `withName` renders the name beside the mark (dialog, settings, filter). A
  seeded, unrenamed type shows its `systemNameKey` through `t()`, the
  `board-name-presentation.ts` precedent; any other type shows its stored name
  verbatim.
- An untyped ticket renders nothing.

### 5.2 Board → Settings → Types

`pp/BoardSettingsPage.tsx`:

- `TABS` becomes `['general', 'columns', 'watchers', 'labels', 'types']`.
  Appended, so every existing `?tab=` link keeps its meaning.
- The tab is `pp/settings/TypesSettingsSection.tsx`, built on the
  `LabelsSettingsSection` / `LabelRow` pattern, over a new facade
  `admin/src/facades/task-types/hooks.ts`:
  - `useBoardTaskTypes`, `useCreateBoardTaskType`, `useUpdateBoardTaskType`,
    `useDeleteBoardTaskType`;
  - key `projectKeys.types(projectId, boardId)`, which `board.updated`
    invalidates beside labels.

Each row, in order:

- **Mark.**
- **Name.** Click to rename inline; Enter saves, Escape cancels.
- **Epic role.** An epic-role type carries a muted pill, *Holds tickets*.
- **Ticket count.** *12 tickets*.
- **Colour.** The label swatch picker. `LabelColorPicker` is renamed
  `ColorSwatchPicker` in the same PR, since it now serves two surfaces; the
  rename changes no behaviour, and `LABEL_PALETTE` stays the one palette.
- **Icon.** A 4×3 grid popover of the twelve marks.
- **Move up / Move down.** Buttons, not a drag, so the order is reachable by
  keyboard and on a phone.
- **Delete.**

**New type** opens an inline form under the list:

- name, colour and icon;
- **What it is**, two radios: *Standard ticket* / *Epic — can hold other
  tickets*;
- a hint under the radios: *Can't be changed later*.

The role shows on each row and cannot be edited. The row's tooltip says why and
what to do instead: make a new type, then delete this one.

**Delete** opens `Dialog`:

- Title: *Delete "Bug"*.
- Body: *12 tickets are Bugs. Change them to:* followed by a `Select` of *No
  type* and the other types.
- For an epic-role type whose epics hold tickets, the select offers only
  epic-role types, and the body says *3 of these epics hold tickets, so they
  can only become another kind of epic.*
- When no epic-role type is left to offer, Delete is disabled and the sentence
  names the remedy: *Remove their tickets first, or add another epic type.*
- A server refusal lands on the select as its field error.
- An archived board renders the section read-only, as it renders Labels.

### 5.3 The ticket dialog

The right column (`.task-dialog-meta`) keeps its order and gains two fields
after `TicketWorkChip`, before Priority.

**Type** — `kanban/TaskTypeField.tsx`:

- A `Select` of *No type* plus the ticket's home board's types, each drawn with
  its mark.
- Last row: *Manage types…*, linking to
  `/projects/:projectId/boards/:homeBoardId/settings?tab=types`, the
  *Manage labels…* precedent.
- **Epic with tickets.** Standard types are disabled when the ticket is an epic
  that holds tickets. The hint reads *Remove its 5 tickets first* (rule H6).
- **Child becoming an epic.** Choosing an epic type for a ticket that sits in
  an epic also clears its Epic field in the draft. The hint reads *It will
  leave "Payments revamp"* (rule H3). If the ticket is in a sprint, the hint
  adds *and its sprint*, because the save clears the iteration (H8).
- It is part of the dialog's draft and explicit Save, as Priority is. It posts
  `typeId` on `POST /api/tasks` and `PATCH /api/tasks/:taskId`.

**Epic** — `kanban/TaskEpicField.tsx`:

- **When it shows.** Only when the ticket's type is not epic-role and its home
  board has an epic-role type. A field that could hold nothing is not drawn
  (Rule zero §3).
- **Picking.** A combobox over `GET /api/tasks/search?boardId=<home>&isEpic=true`
  (§4.4). It lists open epics first, searches on typing, and ends with *None*.
- **Showing the current epic.** A chip with the epic's mark and title, plus
  *Open epic*. That replaces `?task=` through the navigation framework, so Back
  returns to this ticket.
- It is part of the draft. It posts `parentTaskId`.

**Tickets in this epic** — `kanban/TaskEpicChildrenSection.tsx`:

- **Where.** Left column, epic only, between `TaskDocuments` and
  `TaskAttachmentsSection`. It is a section in the column's rhythm (a
  `SectionLabel` heading and dividers), not a bordered box, following the "no
  nesting" rule.
- **Heading.** *Tickets in this epic · 3 of 7 done*, from `progress`.
- **Rows.** Mark, title, column name and assignee. Each opens that ticket
  (`?task=`). The list is `GET /api/tasks/search?parentTaskId=<epic>&includeArchived=true`
  in keyset pages of 25 with *Show more tickets*: the comment list's paging,
  and the one entitled search (§4.4).
- **Actions**, when the viewer can edit:
  - *Add ticket*: the create dialog with this epic preset.
  - *Add existing…*: a picker over
    `?boardId=&isEpic=false&parentTaskId=none`.
  - *Remove from epic*, per row.
- **Save behaviour.** Each action writes the **child** at once
  (`PATCH /api/tasks/:childId { parentTaskId }`), the way comments and
  attachments save at once. The epic's own draft is untouched, and a refusal
  shows on the row.

**Create mode:**

- *Add ticket* opens the ordinary create dialog with `parentTaskId` preset. It
  uses its own draft key, `draftKey('task', 'new-in:<epicId>')`, so a dismissed
  child draft never reappears under a plain *New task*.
- Choosing an epic type hides the Epic field. On a scrum board it also drops
  the active sprint that the header's *New task* passes as `iterationId`
  (H8).
- A new epic shows no children section until it exists.
- **The Create menu** (`kanban/CreateTicketDialog.tsx`) is the same
  `TaskDialog` with no project, so `TaskDestinationFields` picks project and
  board first.
  - Type and Epic read the **chosen destination board's** types and epics.
  - Changing the destination clears both from the draft, since a type or epic
    of the old board would be refused `TYPE_NOT_ON_BOARD` /
    `PARENT_OTHER_BOARD`.
  - Until a board is chosen, both fields are disabled with *Choose a board
    first*.

### 5.4 Cards and lines

- **`KanbanCardContent`** (`kanban/KanbanCard.tsx:56-163`):
  - The top row gains the type mark before `ExternalKeyPill`.
  - A child gains an epic chip after it: the epic's mark and title, truncated,
    from the board read's `epics`. The chip is display only. A second control
    inside the card's own button would be an interactive element inside an
    interactive element; the epic is one tap away in the child's dialog.
  - An epic's footer gains its progress: a check glyph, *3/7*, and the
    accessible label *3 of 7 tickets done*.
- **`KanbanLineContent`** (`:167-186`) gains the type mark before the title.
  Lines stays "title and the priority signal". A mark is one glyph that answers
  "what is this"; an epic chip would crowd the line it exists to keep short.
- **The Backlog's `TaskRow`** (`pp/ProjectBacklogTab.tsx:49-84`) and the
  **Search** result row (`features/search/search-result-items.ts`) gain the
  mark before the title, and nothing else. "Is it a bug?" is the question a
  sprint is planned with and a search result is scanned for. The Backlog grows
  no tree. An epic's row keeps its sprint select disabled, with the hint
  *Epics stay out of sprints* (H8), and lists in the Backlog section, which is
  where a scrum board's epics without sprint tickets are found.

### 5.5 The List view — where the tree lives

`board-view.ts`:

- `BOARD_VIEWS` becomes `['cards', 'lines', 'list']`, still `?view=` through
  `useTabParam`.
- The Configure menu (`pp/ProjectView.tsx`, the `board-configure` group
  beside `view-cards` and `view-lines`) gains a third item:
  - *List*, with the `listTree` icon;
  - help text: *Every ticket in one list, with each epic's tickets under it.*
- *Lines* takes the `rows` drawing so two list-like icons do not sit together.
- `pp/ProjectBoardTab.tsx` renders `BoardListView` for `list` and
  `KanbanBoard` otherwise. `KanbanBoard` does not change.

**Rows** — `kanban/BoardListView.tsx`, over a pure builder
`kanban/board-list-tree.ts` (`buildBoardListRows`):

- **Semantics.** A `<ul>`; each epic's `<li>` holds its row and a nested
  `<ul role="group">` of its tickets. These are nested lists, not nested
  frames, so the no-nesting rule holds: one surface, depth drawn by indent and
  a `--sep` guide line.
- **A row shows:**
  - the chevron, on an epic with tickets;
  - the type mark and the key pill;
  - the title;
  - for an epic, its *3/7*;
  - the column name;
  - assignee, priority, due date and the ticket-work dot.
- **Shared pieces.** The row reuses the card's own assignee pill,
  `RemotePersonPill`, priority glyph, due pill and `TicketWorkCardDot`. Any of
  these still inline in `KanbanCardContent` moves to
  `kanban/ticket-meta.tsx` first, with no visual change, and both callers
  import it.
- **Opening.** A row opens the ticket (`?task=`). There is no drag in the
  list: a column or an epic changes in the dialog or on the board.
- **Order is the board's own.** A row sorts by its column's position (no
  column — archived — last), then its order in the board read, which is already
  `orderForRender`'s. Top level holds every epic and every ticket without an
  epic. Each epic's tickets follow it in the same order, whatever columns they
  are in. The list is the board read down its columns, with each epic's work
  gathered under it.
- **Context rows.** A child whose epic is not in `tasks` (a scrum board's
  sprint, the 500 cap, a filter) still sits under that epic. The epic is drawn
  from `epics` as a *context row*: muted, still openable, with the accessible
  description *Shown for the tickets under it*.
- **Archived rows.** With *Show archived*, archived tickets appear in place,
  muted with their status pill, last within their level.

**Collapse:**

- The chevron is a separate button with `aria-expanded`, `aria-controls` and
  the label *Collapse "Payments revamp"* / *Expand …*. It is a 44 px target
  on touch, the `SidebarMenuRow` chevron's contract.
- Every epic starts expanded. What a reader collapsed is a per-device
  convenience in `localStorage`, `nessie.board.<boardId>.collapsed-epics`,
  read once per mount and written on toggle, with every access in `try/catch`.
  This is the `nessie.sidebar.agent-conversations-expanded` precedent in
  [content and drafts](../../navigation/content-and-drafts.md). It is not in
  the URL because nobody shares a collapse state.
- *Collapse all* / *Expand all* sits at the head of the list whenever any epic
  holds tickets.
- **Filtering.** While the assignee or type filter narrows the board, the tree
  shows every match. An epic that does not match but holds matches is a
  context row, expanded. The chevrons work for the moment and are not
  remembered. Clearing the filter restores what was remembered.

**Adding under an epic.** An epic row carries *Add a ticket to "…"*: a `+`
button, shown on hover or focus and always on touch. It opens the §5.3 create
dialog with the epic preset. This is the in-context doorway for building an
epic out, where the tree is being read.

**Phone.** The same list: one column, rows at least 44 px, meta cut to mark,
title and column name. It is the first board view that is not paged by
columns.

### 5.6 Type filter

- `kanban/BoardTypeFilter.tsx` and `kanban/board-type-filter.ts`: a listbox
  beside the assignee filter, offering *All types*, *No type*, and each type
  with its mark.
- It lives in `?type=` (`all` is the absent value), kept by hand in
  `useBoardChrome` exactly as `?assignee=` is: not `useTabParam`, `replace`,
  and the updater form.
- It is applied in `visibleTasks` beside `matchesAssigneeFilter`, so it acts
  in Cards, Lines and List alike.
- It is drawn only when the board has a type, and its last row is *Manage
  types…*.
- This is the control types exist to serve: *show me the bugs*.

### 5.7 Strings, accessibility, phone

- Every string goes into all seven locales (`en-GB` reference, `en-US`, `cs`,
  `de`, `fr`, `it`, `es`) under `projects.json`, with `pnpm lint:translations`
  and `report-raw-ui-strings --check` green before the PR opens (the
  `AGENTS.md` rule). The namespaces are:
  - `taskTypes.*`: settings, the system names `taskTypes.system.bug|feature|epic`,
    and the delete dialog;
  - `taskDialog.type*`, `taskDialog.epic*`, `taskDialog.epicChildren*`;
  - `boardView.list*`, `boardList.*`, `boardTypeFilter.*`.
- Counts use `_one` / `_other`, and Czech `_few` (`pnpm audit:translations`).
- **Refusals** arrive as codes and are worded by the client beside the field
  they name. A code that no sentence exists for is a failing test, not a raw
  code on screen.

### 5.8 Doorways — Rule zero, check one

| Capability | Home | Doorways |
|---|---|---|
| A board's types | Board → Settings → **Types** | Type field *Manage types…*; type filter *Manage types…*; Configure → *Board settings…* |
| A ticket's type | Dialog **Type** field | Mark on every card, line and list row; type filter |
| An epic's tickets | The epic's dialog, **Tickets in this epic**, and the **List** view | Configure → *List*; a child's **Epic** field → *Open epic*; the epic chip on a child's card; an epic card's *3/7* |
| Building an epic | *Add ticket* / *Add existing…* in the epic's dialog | The epic row's `+` in the List |
