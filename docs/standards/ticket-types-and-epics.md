# Ticket types and epics

Authoritative standard. `AGENTS.md` → "Architecture" carries the one-line
summary and points here; **this file is the rule.** The design, its decisions
and the alternatives it rejected are in
[docs/plans/2026-09-29-epics-and-ticket-types/overview.md](../plans/2026-09-29-epics-and-ticket-types/overview.md);
where that plan and the code differ, the code and this file win.

A type is its board's; an epic is a ticket whose type holds tickets of the same
board, one level deep; and one writer keeps the tree true. A ticket that waits
for another is a separate relation, with its own writer:
[ticket dependencies](ticket-numbers-and-dependencies.md#dependencies).

## Table of Contents

- [A type is its board's](#a-type-is-its-boards)
- [A ticket's type is its home board's](#a-tickets-type-is-its-home-boards)
- [The hierarchy](#the-hierarchy)
- [The lock](#the-lock)
- [Administering a board's types](#administering-a-boards-types)
- [Moving and removal](#moving-and-removal)
- [Reads](#reads)
- [Where a person meets types and epics](#where-a-person-meets-types-and-epics)
- [The ticket dialog](#the-ticket-dialog)
- [The List view](#the-list-view)
- [Cards and lines](#cards-and-lines)
- [Ticket work](#ticket-work)
- [Agents](#agents)
- [Verification](#verification)

## A type is its board's

- **A `TaskType` belongs to one board, exactly as a `TaskLabel` does**
  ([ticket activity](ticket-activity.md) → "Labels"): unique on that board by
  `normalizeLabelName`, with `projectId` denormalised and pinned to the board's
  project by a composite foreign key, and cascaded with its board as a backstop.
  The same name on two boards is two types.
- **Every board starts with Bug, Feature and Epic**, seeded inside the
  transaction that creates the board, so no board is ever committed without
  them: `createProjectForUser` (a project and its first board),
  `seedDefaultBoard` (the bootstrap seed, the UOA team-target provisioner and
  the board read's lazy seed) and `createBoard`. A board made from another
  (`copyColumnsFromBoardId`) copies that board's types instead, in its order.
  The `20260929150000_task_types` migration seeded every active board; an
  archived board got nothing, because its snapshot's tickets are all untyped.
  A test board built with a bare `prisma.board.create` has no types and needs
  none.
- **A seeded type keeps its `systemNameKey` until a person renames it**, and
  the admin translates it (`taskTypes.system.*`, `taskTypeName`) — the
  `Board.systemNameKey` precedent. Any rename clears it for good; a suffixed
  name (below) never carries one.
- **`role` is `standard` or `epic`, chosen once, when the type is made.** The
  create body takes `role` (absent is `standard`); the update body has no
  `role` key, so a change is refused as an unknown key — the precedent of a
  custom field's `type`. Board → Settings → Types asks it on a new type
  (*Standard ticket*, or *Epic — can hold other tickets; can't be changed
  later*) and marks an epic type's row *Holds tickets*.
- **A type's look is data from closed vocabularies.** Its colour is a
  lower-case `#rrggbb` from the label palette's rule (`LabelColorSchema`), and
  its mark is one of the twelve meanings in `TASK_TYPE_ICONS` — meanings, not
  drawings. The admin maps each to an icon-library drawing in one exhaustive
  table (`TASK_TYPE_ICON_MARKS`), and `TaskTypeMark` is the one drawing of a
  type anywhere: the icon on a small square, the hex mixed into the surface
  tokens as a label's is, the glyph in `--tx`, the (translated) name as its
  accessible name and tooltip. Colour is never the only signal.

## A ticket's type is its home board's

- **`Task.typeId` is nullable, and null is "No type".** There is no default
  type and no backfill: every board-unaware writer — an agent run, a trigger,
  inbound mail — writes an untyped ticket, exactly as before.
- **A type is its home board's — the writer's rule, not a foreign key**,
  because a default-board ticket (`boardId: null`) has no board id to compose
  one with. The home board is `resolveTaskHomeBoard` (`Task.boardId ??` the
  project's default); a projectless ticket has none and carries no type. The
  rule is kept in three places, all in `task-types.ts`:
  - `refuseTaskTypeOffBoard` before anything is written — before a provider
    write-back too, the way the label plan runs;
  - `lockTaskForTypeChange` again inside the write, under the ticket's row
    lock — the lock every task write takes first, and the one a move to
    another board holds — so the check and the write see one board;
  - `catchTaskTypeOffBoard`, which answers a type deleted between the check
    and the write (the foreign key's `P2003`) with the same refusal.

  The refusal is `TYPE_NOT_ON_BOARD` everywhere: a 400 on the `typeId` field
  from `POST /api/v1/tasks` and `PATCH /api/v1/tasks/:taskId`, a sentence naming
  `ticket_board_read` from the worker's tools, and one naming
  `nessie_task_type_list` from MCP.
- **History.** A change writes `type_changed { from, to }` with `by` and
  `origin` (`TypeChangedTaskEventPayloadSchema`), and setting the type a ticket
  already has writes nothing. The `created` event names the `typeId` the ticket
  landed with. Neither `type_changed` nor `type_rehomed` is in
  `TICKET_TRIGGER_EVENT_TYPES`, so no type change starts or steers agent work.
- **A mirrored ticket's type is Nessie's own.** Inbound sync
  (`applyInboundItem`) writes named columns and never `typeId`, so a person's
  type survives every sync, and `updateProjectTask`'s write-back never sends
  it upstream. Jira's issue type keeps landing in the source's own *Type*
  custom field until provider types are mapped (a later phase), so a Jira
  ticket can show both.

## The hierarchy

- **An epic is an ordinary ticket whose type has the `epic` role**, and it
  holds tickets of its own board through `Task.parentTaskId`, one level deep.
  There is no separate epic entity: an epic has its own column, status,
  assignee and history, set by people; its progress is derived, its status is
  not. A mirrored ticket's epic is Nessie's own, like its type: sync never
  writes `parentTaskId`.
- **The rules**, each refused with its code and the body key it is about:

  | Rule | Refusal | Field |
  |---|---|---|
  | H1 — a ticket is never its own parent | the `tasks_parent_not_self` CHECK — the storage layer's one hierarchy rule | — |
  | H2 — a parent is an epic | `PARENT_NOT_EPIC` | `parentTaskId` |
  | H3 — an epic is in no epic | `EPIC_CANNOT_HAVE_PARENT` | `parentTaskId`, or `typeId` for a ticket becoming an epic |
  | H4 — an epic and its tickets share a home board | `PARENT_OTHER_BOARD` | `parentTaskId` |
  | H5 — a new epic is open (not archived, failed or cancelled) | `PARENT_CLOSED` | `parentTaskId` |
  | H6 — a ticket that holds tickets keeps an epic type | `EPIC_HAS_CHILDREN`, with `count` (409) | `typeId`, or `columnId` for a move |
  | H7 — a type and an epic need a board, and the caller may read the epic | `TYPE_NOT_ON_BOARD` / `PARENT_NOT_FOUND` | `typeId` / `parentTaskId` |
  | H8 — an epic is in no sprint | `EPIC_NOT_IN_ITERATION` | `iterationId` |

  - **An id never confirms a ticket exists.** An epic the caller may not read
    — through the same gate its door reads tickets with (`parentReadable`) — a
    garbage id and an id of nothing are all `PARENT_NOT_FOUND`.
  - **A ticket becoming an epic leaves its epic in the same write** (one patch
    of `typeId` and `parentTaskId: null` passes; `typeId` alone is refused on
    `typeId`), **and leaves its sprint** — not refused, cleared, because the
    dialog has no sprint field a refusal could send a person to. A create or a
    sprint change of an epic is refused `EPIC_NOT_IN_ITERATION`.
- **One writer.** `packages/team-admin/src/task-hierarchy.ts` decides H2–H8
  with one pure judge over loaded facts (`judgeTaskHierarchy`), asked twice:
  unlocked (`planTaskHierarchy`, before any provider write-back, as
  `planTaskLabels` runs) and again under the locks (`lockAndCheckTaskHierarchy`,
  below), so the two cannot drift. The create, the update, the sprint setter
  (`setProjectTaskIteration`), the move (`detachForBoardMove`), a type's delete
  and removal's move all go through it. The grouping gesture's writer
  (`groupProjectTask`) asks the same judge under those locks.
- **Wire.** A route answers each refusal with its code, its sentence
  (`taskHierarchyRefusalSentence`), `field`, and `details: { field, count? }`
  (`sendTaskActivityError`): 409 for `EPIC_HAS_CHILDREN`, 400 for the rest.
  The admin words each code itself (`taskHierarchy.*`), beside the field the
  server named; the worker's tools and MCP answer the sentence.
- **History.** `parent_changed { from, to, reason? }` with `by` and `origin`
  (`ParentChangedTaskEventPayloadSchema`; `null` is "in no epic"), written by
  every change of epic and never for a non-change. `reason: 'moved_board'`
  marks a ticket that left its epic because it moved board, which nobody chose
  on its own. It is history only — not in `TICKET_TRIGGER_EVENT_TYPES` — and the
  `created` event names the `parentTaskId` a ticket was made in.
- **The links from before epics.** `20260929170000_task_epics` cleared every
  spawn-era `parent_task_id` except on archived boards, whose snapshot no write
  may touch; those are inert (every read projects a link only to a readable
  epic of the child's own board) and removal's move clears them.

## The lock

- **Rows, then the project.** A hierarchy write locks the ticket's row and the
  row of the epic it names, `FOR UPDATE` in id order (`lockTaskRows`), then its
  project's row (`lockTaskRowsThenProject`) — the order every task `UPDATE`
  already takes through `tasks_protect_archived_board`. Every other task write
  in the project needs that project row, so under it no epic's role or board
  can change and no epic can gain a ticket: the judge and the write see one
  state.
- **Why the epic's row too.** The link's foreign-key check takes a share lock
  on the epic's row after the write holds the project. A type change or a move
  of that epic holds its row `FOR UPDATE` and waits on the project, so without
  the epic's row in the first lock the two wait on each other: `40P01`. With it,
  they queue on the row and the loser is refused by the locked re-check
  (`EPIC_HAS_CHILDREN`, `PARENT_NOT_EPIC`, `PARENT_OTHER_BOARD`).
- **Id order across a whole write.** The update takes the hierarchy's rows
  (`lockTaskHierarchyRows`) before the type change's own row lock, so every row
  a write locks is taken in id order; the sprint setter and the move lock their
  ticket's row, then the project.

## Administering a board's types

- **Routes** (`api/src/routes/task-types.ts`):
  `GET /api/v1/tasks/projects/:projectId/boards/:boardId/types`,
  `POST …/types`, `PATCH …/types/:typeId` and `POST …/types/:typeId/delete`.
  Reading is reading the project; every write is changing the project
  (`requireProjectModifier`) — the board gate labels and columns take, shared
  through `board-route-gate.ts`. Setting a *ticket's* type is an ordinary ticket
  edit behind `requireTaskAccess`.
- **Refusals** (`sendTaskTypeError`): `TYPE_NAME_TAKEN` 409 on `name`, carrying
  the board's own type in `details.type`; `TYPE_NOT_FOUND` 404;
  `TYPE_REPLACEMENT_INVALID` 400 on `replacementTypeId` (with
  `epicsWithChildren` or `ticketsWithParent` in `details` when the tree refused
  it); `BOARD_ARCHIVED` 409.
- **A rename** clears `systemNameKey`; a colour is stored lower-case; a
  `position` moves the type among its board's types and renumbers the rest in
  one transaction.
- **Types settings** offers a pencil Edit action beside each type. It opens
  the existing name editor with Save and Cancel; failed saves retain the draft
  and explain the error. The name remains a rename doorway. Ordering uses
  `SortableSettingsList` and its three-bar handle, shared with Columns settings:
  pointer, touch and keyboard, with cancellation and confirmed-order recovery
  after a failed save. Readers have no edit or reorder controls. The type list
  refetch completes before a successful move releases its proposed order.
- **Delete names its replacement, and the choice is required.** The body is
  `{ replacementTypeId: uuid | null }`: another type of the same board, or
  null for "No type" — never a default. One transaction locks the tickets of
  that type in id order and then the project row (the order every task write
  already takes), re-points them, deletes the row and writes one
  `task_type.delete` audit row `{ typeId, name, replacementTypeId, ticketCount }`.
  No ticket gets a `type_changed`, the way deleting a label writes no history.
  It is `POST …/delete` rather than a `DELETE` with a body, the shape board
  removal took.
- **The tree survives a delete.** An epic type whose epics hold tickets may be
  replaced only by another epic type (H6, `epicsWithChildren`); a type whose
  tickets sit in an epic may not be replaced by an epic type (H3,
  `ticketsWithParent`); tickets that become epics by the replacement leave
  their sprints (H8). The settings read counts an epic type's
  `epicsHoldingTickets`, so the delete dialog offers only epic types — or,
  with none left, names the remedy — before anything is sent.
- **An archived board's types are frozen**: the functions answer
  `BOARD_ARCHIVED`, and the `task_types_protect_archive` trigger
  (`protect_archived_board_structure`, the one columns, labels and watchers
  share) refuses every other door.
- **Realtime.** Every type write publishes `board.updated { projectId }`
  (`publishProjectBoardUpdated`), ids only — no type name ever rides a frame —
  and the admin reads `projectKeys.types(projectId)` and the project's cards
  again on it.

## Moving and removal

- **A type follows its ticket to another board by name *and* role.** The
  equivalent on the destination is the type with the same normalised name and
  the same role (`findOrCreateTaskTypeOnBoard`), created there when missing
  with the same name, colour, mark, role and system key. When the name is held
  there by a type of the *other* role, the incoming type takes
  `"<name> (<source board>)"` (then `"<name> (<source board> 2)"`, …) and no
  system key — and the next ticket of the same type finds that one by the same
  rule. Matching the role is what keeps an epic an epic across a move.
- **A board change is decided on the resolved home board, never on the raw
  ids.** `moveProjectTaskToColumn` locks the ticket's row and resolves its home
  board (`lockTaskHomeBoard`) inside the move's transaction. A default-board
  ticket moving between its own board's columns is no board change: its
  `boardId` is written (the row now says what it meant) and nothing that
  belongs to the board moves. On a real change `rehomeTaskType` runs beside
  `rehomeTaskLabels` and writes one `type_rehomed { fromBoardId, toBoardId,
  from, to }`.
- **Nothing of the tree leaves with a ticket.** On a real board change
  `detachForBoardMove` takes a ticket out of its epic (`parent_changed` with
  `moved_board`), and the move answers `leftEpicId` so a tool can say so. An
  epic that still holds tickets stays on its board: `EPIC_HAS_CHILDREN` on
  `columnId`, refused before any provider write-back and again under the locks.
- **A default-board change keeps a tree whole.** `updateBoard` promoting
  another default materialises every `boardId: null` ticket to the old default
  under the project lock, so an epic and its tickets stay on one board (H4),
  and a move between two of the old board's columns keeps type and epic.
- **Removal's `move` carries the pool's types** (`rehomeBoardTaskTypes`, beside
  `rehomeBoardLabels`): a type with an equivalent on the target has its tickets
  re-pointed and is deleted; any other moves across as the same row (its id
  survives), suffixed only on a role clash. The pool moves whole, so every tree
  in it does, and a `parentTaskId` that points outside the moved pool (a link
  from before epics) is cleared. `delete` removes the types with the board;
  `archive` freezes them and their trees
  ([board lifecycle](board-lifecycle.md)).

## Reads

`packages/team-admin/src/task-hierarchy-reads.ts` is the only reader that joins
an epic's tickets. Readability is always the caller's callback — the API's
`canUserReadRunDerivedRecord` (`taskReadableBy`), the worker tools' member gate
— the precedent `searchProjectTasks`' own `isReadable` set.

- **A link names only a readable epic of the ticket's own board.** Every read
  — the board read, a ticket's detail, a search page, `GET /api/v1/tasks`, a
  tool's answer — projects `parentTaskId` only when it names a readable
  epic-role ticket of the child's own home board (`projectReadableParents`,
  `withBoardEpics`); anything else reads as null and the child sits at the top
  of that reader's tree.
- **The board read's `epics`** (`BoardTasksResponse.epics`, `EpicSummary`):
  every epic among the cards and every epic a card is in — one a scrum sprint
  or the read cap left out included — each with its column on this board and
  `progress { total, done }`. `total` leaves out cancelled tickets, `done`
  counts status `done` (an archived done ticket included), and both count only
  tickets the reader may read. Two reads for the epics, one for their tickets
  and one for their pins, bounded by the ids the page names.
- **A ticket's detail** (`GET /api/v1/tasks/:id`, `nessie_task_get`,
  `describeTaskPlacement`) adds `parent` — its epic's summary — and, for an
  epic, `progress`, through the same epic read on the ticket's own board.
- **The one ticket search.** `GET /api/v1/tasks/search` takes `boardId`, `typeId`
  (or `none`), `isEpic`, `parentTaskId` (or `none`) and `includeArchived`, as
  `ticket_search` does. Filters alone are a query; `query` is needed only
  without one. An epic's tickets list only when the caller may read the epic
  (`canListEpicTickets`), otherwise the page is empty. Text and filters always
  combine: text is the shared ticket matcher's
  ([ticket activity](ticket-activity.md)), and ranked search with meaning is
  `GET /api/v1/messaging/search`, so this route has no mode. Searches naming an
  epic sort by `parentPosition ASC NULLS LAST, id ASC`; their forward/backward
  cursors carry that same rank. Other searches keep activity-time order.

## Where a person meets types and epics

| Capability | Home | Doorways |
|---|---|---|
| A board's types | Board → Settings → **Types** (`?tab=types`, appended to the tabs); what a type is — a standard ticket or an epic — chosen when it is made | The Type field's *Manage types…*; the type filter's *Manage types…*; Configure → *Board settings…* |
| A ticket's type | The ticket dialog's **Type** field (at the head of its right column, after an agent's work chip; part of the draft and its Save) | The mark on every card, line and list row — so on chat ticket lists, which reuse the line — the Backlog row and search results; the board's type filter |
| Tickets of one type | The board's **type filter** (`?type=`: `all` is the absent value, `none` is untyped, else a type id of this board; kept by hand like `?assignee=`, applied in `visibleTasks` for every view) | Drawn only when the board has a type; its filtered-empty state offers *Show all types* |
| A ticket's epic | The ticket dialog's **Epic** field (after Type; part of the draft and its Save) | The epic chip on its card; its place in the List view |
| An epic's tickets | The epic's dialog, **Tickets in this epic**, and the **List** view | Configure → *List*; a child's Epic field → *Open epic*; the epic chip on a child's card; an epic card's *3/7* |
| Building an epic | *Add ticket* / *Add existing…* in the epic's dialog | The `+` on an epic's row in the List |

- The Type and Epic fields offer only the home board's types and epics. The
  Create menu's ticket reads its chosen destination board's, waits with
  *Choose a board first* until it has one, and a change of board or project
  clears type, epic and labels from the draft.
- The Type field chooses from `TaskTypeMenu`, a listbox that draws each type's
  mark (a native select cannot); a ticket — an epic for the Epic field, a free
  ticket for *Add existing…* — is chosen from `TicketSearchPicker`, over the
  one ticket search.
- The board's type filter is a header **menu** (`board-type-filter-action.ts`,
  `kind: 'menu'`), not a pinned control. Pinning is for a picker a menu row
  cannot stand in for, such as whose cards with avatars and a search, and a
  handful of types can be rows. So on a phone it folds into More instead of
  squeezing the board's name. On a desktop its button names the type the board
  is narrowed to and is drawn selected while it narrows. Its rows are radios
  over `?type=`, followed by *Manage types…*.

## The ticket dialog

Opening a ticket from a project or conversation refreshes its entitled detail.
The dialog takes the hierarchy, source conversation and epic chip from that
same response. Its code can load in parallel. A new selection absent from the
response and picker, such as a prefilled epic on a new ticket, still gets its
own read. Reopening the ticket checks access again, including on a board that
stayed mounted. A failed check closes access to the ticket and its source.

- **Epic field** (`TaskEpicField`): the home board's epics through the one
  search, open ones first; a failed, cancelled or archived one shown but not
  offered (H5); and *No epic*. The current epic is a chip with its mark and
  title, plus *Open epic*, which pushes the epic's `?task=` so Back returns to
  the ticket. It is not drawn for an epic (or a draft whose type is an epic's),
  nor on a board with no epic type.
- **Type field and the tree.** An epic that holds tickets offers only epic
  types, the rest disabled with *Remove its N tickets first* (H6). A ticket in
  an epic whose draft type becomes an epic's leaves its epic in the draft
  (H3), and its sprint, and the hint says so (*It will leave "…"*).
- **Tickets in this epic** (`TaskEpicChildrenSection`, an epic only): in the
  left column between Documents and Attachments, a section in the column's
  rhythm, not a bordered box. Its heading carries the progress (*Tickets in
  this epic · 3 of 7 done*); each row — mark, title, status, assignee — opens
  that ticket; 25 rows a page with *Show more tickets*, archived tickets
  included. *Add ticket* steps this dialog to a new ticket with the epic preset
  (its own draft key, `new-in:<epicId>`, so a plain *New task* never reopens
  it) and back when it is made; *Add existing…* offers the board's tickets in
  no epic; *Remove from epic* and keyboard-accessible Move up/Move down on each row. Each action writes that ticket at
  once — the epic's own draft is untouched — and a refusal shows on its row.
- **A create of an epic drops the board's active sprint** (H8) that the
  header's *New task* passes on a scrum board.
- **Every refusal is worded beside its field** (`taskHierarchyRefusal`), from
  the code and the field the route named — never the code itself.
- `task.updated` refreshes every open dialog's detail read, so an open epic's
  progress follows its tickets.

## The List view

- **Configure → *List*** (`?view=list`, `BoardListView`): every ticket of the
  board in one list, each epic's tickets indented under it across all columns. Nested lists, one surface: depth is an indent and a
  `--sep` guide line, never a nested frame. A row opens its ticket; there is no
  drag.
- **Order** (`buildBoardListTree`): top-level rows follow column order and the
  board read's order. Children follow canonical `parentPosition`, then id;
  unranked children follow ranked ones. Archived rows appear with *Show archived*.
  Context rows sort after their column's own rows.
- **Context rows.** An epic the read left out (a scrum sprint, the read cap),
  or one a filter does not match but whose tickets it does, is drawn muted
  from the read's `epics` and described as *Shown for the tickets under it*.
- **Folds** are per board and per device (`nessie.board.<boardId>.collapsed-
  epics`, `useCollapsedEpics`; every storage access guarded, so a store that
  throws leaves every epic open). A filter opens every group for the moment,
  and clearing it restores what was remembered. *Collapse all* / *Expand all*
  head the list.
- **The `+`** on an open epic's row opens the create dialog with that epic
  preset; under a fine pointer it shows on hover or focus, under a finger
  always.
- **Geometry.** Under a coarse pointer rows and targets are 44 px; a list
  narrower than 40rem (a container query) keeps the mark, the title and the
  column and leaves the rest to the dialog. Tab walks an epic's row chevron →
  row → `+`.

## Cards and lines

- **One epic across stages.** `projectKanbanGroups` projects an epic into every
  column containing its visible tickets. Each header opens the same epic;
  no duplicate task is stored. An empty epic appears in its own column. A
  filtered or sprint-omitted epic remains a context header for matching children.
  Archived children appear in their epic's Archived group with Show archived.
- **Expanded and collapsed.** Each column's epic starts expanded. The chevron
  folds it to its title, overall progress and a count of tickets in that column.
  The existing guarded per-board/device collapse store remembers each projection
  separately. Filters temporarily open groups. Motion respects reduced-motion
  preferences. Child rows reuse the shared ticket line and have individual handles.
- **Header order.** Each epic header uses the same right-hand pointer/keyboard
  drag handle as its tickets. It
  reorders that epic's projection within its current column, expanded or collapsed.
  Projections sort by their earliest child placement; empty epics use their own
  placement. `POST /api/v1/tasks/:taskId/epic-column-order` names the column and a
  readable `beforeTaskId` neighbor (null appends), through the ticket-activity and
  disclosure gates. Its writer materializes the column with each epic's children
  as one contiguous block, including undisclosed siblings without returning them.
  Child membership, status and `parentPosition` stay unchanged; projections in
  other columns retain their order. Cross-column header drops are refused.
- **The ticket follows the pointer.** A drag carries the ticket's actual card
  or line, including its visible metadata and grip, at its original width and
  height. The grip stays at the grabbed position as the pointer moves. An epic
  carries its header and currently visible children. These inert copies use the
  shared overlay portal, so page clipping and navigation transforms cannot
  offset or hide them. The source slot and destination marker remain separate
  from the moving ticket; releasing or cancelling removes the copy.
- **Placement lock.** Header order and ordinary column moves share
  `withLockedBoardTaskPool`: discover the current source and destination boards'
  task pools, lock their rows in id order, then lock the project and recheck the
  pools. New arrivals or default-board changes retry local discovery before any
  writes. Local-only moves and header ordering refuse after five pool changes.
  If the provider accepted a transition (`{ok:true}`), local pool discovery keeps
  retrying until stable, without repeating the provider call; a native `null`
  response retains the bounded refusal. Pool churn can delay reconciliation but
  cannot produce a pool-change refusal after external success. Other failures
  still propagate; remote and database writes are not an atomic commit.
  Provider transitions stay outside transaction locks. This prevents parallel
  column reindex writes from deadlocking on each other's placement rows. Ordinary
  moves also keep projections contiguous using the existing parent order.
- **Drop location decides membership.** Dropping a child into a column's root
  track or between its root cards removes it from its epic. Dragging toward an
  outside slot shows an accent insertion marker at the destination; an empty
  column shows a dashed ticket slot. These previews stay outside the epic and
  do not move the targets while the pointer hovers. Dropping into an
  epic's header/body or between its children attaches it there. A cross-column
  drop also runs the existing column-move writer: status, pickup and provider
  write-back retain their rules. Other children keep their stages. The dialog's
  Epic field and Remove action remain available for membership edits.
- **Grouping.** Card edges show an insertion line. Holding over a standard
  ticket's center for 550 ms highlights grouping without changing the card's
  collision area; releasing promotes that target
  and attaches the source in one transaction. An existing epic header accepts
  children immediately, opening a collapsed group during the preview without
  moving the epic out of the way. An expanded group's highlight preserves its
  height, so dragging past it does not displace the next root ticket. Only the gap above an epic is a root insertion
  slot; child-row edges reorder inside it. Grouping preserves
  each child's stage; dropping into a different column changes its stage.
- **Atomic write.** `POST /api/v1/tasks/:taskId/group` takes `parentTaskId` and an
  optional `beforeTaskId` anchor, through the shared ticket-activity gate.
  `groupProjectTask` authorizes every named ticket, locks all destination siblings
  and both tickets in id order, then the project, and retries if another sibling
  appeared. It asks the shared hierarchy judge, promotes using the built-in Epic
  type (otherwise the first epic-role type), clears that target's sprint and
  writes parentage and sibling order together. No epic type gives a visible
  settings remedy. Rejections leave promotion and order untouched.
- **Sibling order.** `Task.parentPosition` is separate from column placement.
  Reordering names a visible sibling, so filtered-out siblings retain relative
  order. The board, List view and paginated epic detail all use the same order.
  Detaching or changing parents through a normal ticket edit clears the old rank.
  The migration preserves existing children in creation/id order.
- **Other surfaces.** A child's standalone card names its epic with `EpicChip`;
  `EpicProgressCount` draws the board read's entitled progress. Chat ticket
  previews reuse those same content components.

## Ticket work

- Every ticket type, including an epic, can use the same agent workflow.
  Project Manager may narrow a trigger to named type ids. Matching happens
  before pickup assignment and again under the ticket lock before work starts;
  changing a type alone does not start work. See [ticket work](ticket-work.md).

## Agents

The three agent surfaces call the same functions with the same refusals
([ticket activity](ticket-activity.md) → "The three agent surfaces mirror one
function").

- **Personal Assistant and peer builtins**: `typeId` on `ticket_create` and
  `ticket_update` (null clears), and `parentTicketId` beside it (null takes the
  ticket out of its epic). `ticket_read` says `Type: Bug (typeId=…)` and
  `Epic: … (ticketId=…)`, or for an epic its progress and first 20 tickets, then
  where `ticket_search` lists the rest; `ticket_search` takes `typeId`, `isEpic`
  and `parentTicketId` (each with `none`); `ticket_move` says when a ticket left
  its epic; `ticket_iteration_set` refuses an epic. Every `ticketLine` leads
  with the type (`[Bug] Login fails`), and every board read —
  `ticket_board_read`, `project_structure_read`, `project_create`,
  `ticket_board_create` — names each board's types with their ids, an epic type
  marked `epic` (`ticket-hierarchy-lines.ts`, `formatBoardStructureLines`). The
  refusal sentences live in `ticket-refusals.ts`. No new tool ids: peer and
  `ticket.work` runs reach `typeId` and `parentTicketId` through the tools they
  already hold.
- **MCP**: `typeId` and `parentTaskId` on `nessie_task_create` and
  `nessie_task_update`; `types` and `epics` on `nessie_board_get`; `parent` and
  `progress` on `nessie_task_get`; a note on `nessie_task_move` when the task
  left its epic; and `nessie_task_type_{list,create,update,delete}`
  (`boards_read` for the list, `boards_write` for the rest; `_create` takes
  `role`), each publishing `board.updated` as the routes do; `_delete` requires
  `replacementTypeId`.
- **On `ticket_create` both names parse on every door.** `parentTicketId` and
  `parentTaskId` are one argument (`CREATE_TICKET_ALIASES` in `@nessie/schemas`);
  two different values are refused. On the other verbs each door still takes its
  own name.
- **The epic an agent names is asked through the gate its tool reads tickets
  with**: one it may not read is `PARENT_NOT_FOUND`.
- **Type administration is MCP-only among agents**, as label administration
  is: it is board administration, which the Personal Assistant leaves to the
  settings page.

## Verification

- `packages/team-admin/test/task-types-db.test.ts`: uniqueness, rename and
  reorder, the role chosen on create and kept out of updates, every creator's
  seed and the copy, the archived refusal and trigger, delete with a
  replacement (one audit row, no history), `TYPE_NOT_ON_BOARD` for another
  board's type and a projectless ticket, the move by name and role (created
  when missing, suffixed on a role clash, a default-board move re-homing
  nothing) and removal's `move`.
- `packages/team-admin/test/task-hierarchy-db.test.ts`: H1–H8 each with its
  code and field, the one patch that makes a ticket an epic and clears its
  epic, a sprint's ticket made an epic leaving the sprint, the move's detach
  and refusal and the default board's keep, a default-board change keeping a
  tree whole, removal's move clearing a stale link, and a type delete's H3/H6
  refusals.
- `packages/team-admin/test/task-hierarchy-races-db.test.ts`: two real
  connections held at the project row until both wait — an attach racing its
  epic becoming a Bug, and an attach racing its epic's move, in both orders —
  and a hierarchy save beside an ordinary save of the same ticket committing
  with no `40P01` (inverting the lock order fails it).
- `packages/team-admin/test/task-hierarchy-reads-db.test.ts`: the board read's
  epics and progress, context summaries for a sprint and the cap, an
  unreadable epic or ticket, `projectReadableParents`, and the search filters.
- `packages/team-admin/test/board-source-apply.test.ts`: sync leaves `typeId`
  alone.
- `api/test/task-epics-migration.test.ts`, `api/test/task-epics-routes.test.ts`
  (the refusals on their fields, detail and move, the link projected only to a
  reader of the epic on the board read, the detail and the search, the search
  filters and `SEARCH_FILTERS_FULLTEXT_ONLY`), `api/test/mcp-task-epics.test.ts`,
  `api/test/task-types-routes.test.ts`, `api/test/mcp-task-types.test.ts`.
- `worker/test/db/ticket-trigger-dispatch.test.ts` (all types under the same origin rule),
  `worker/test/db/ticket-work-epics.test.ts` (pickup, type rechecks and assignment),
  `worker/test/ticket-trigger-decision.test.ts`,
  `worker/test/pa-tools-ticket-epics.test.ts` and
  `worker/test/pa-tools-ticket-types.test.ts`.
- `packages/schemas/src/__tests__/task-hierarchy.test.ts` and
  `task-events.test.ts` (`parent_changed`); `admin/test/board-list-tree.test.ts`,
  `admin/test/epic-list-storage-and-refusals.test.tsx` and
  `admin/test/task-types.test.ts`.
- Browser, headless:
  - `pnpm --filter @nessie/admin test:e2e:task-dialog` — scenarios `types` and
    `type-field` (shots 40–44), `epic` and `child` (shots 45–49), and `types`
    with `&epics=1` — a role chosen on the form, *Holds tickets*, and the
    epic-only replacement (shots 50–51) — at 1280 and 390 px;
  - `test:e2e:board-list` — the List view at 1280 and 390 px;
  - `test:e2e:agent-triggers` — the marks on the board's cards and lines, the
    epic chip, an epic's progress and historical work chips;
  - `DATABASE_URL=… test:e2e:epics` (`admin/e2e/project-usability/epics.mjs`) —
    the real stack, on its own ports.
  - `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:ticket-grouping` —
    real board gestures and database reads: promotion, stable collapsed-epic
    previews, drag-out above an epic, rejoining, cross-column membership and
    stage changes, shared right-hand handles, sibling/header order and reloads.
    Desktop and phone screenshots cover expanded and collapsed groups.
    Set `NESSIE_TICKET_GROUPING_ARTIFACTS_DIR` to preserve screenshots outside
    a disposable worktree.
