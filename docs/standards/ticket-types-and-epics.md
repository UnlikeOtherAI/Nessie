# Ticket types and epics

Authoritative standard. `AGENTS.md` → "Architecture" carries the one-line
summary and points here; **this file is the rule.** The design, its decisions
and the alternatives it rejected are in
[docs/plans/2026-09-29-epics-and-ticket-types/overview.md](../plans/2026-09-29-epics-and-ticket-types/overview.md);
where that plan and the code differ, the code and this file win.

This file currently states **ticket types**. Epics — the hierarchy an
epic-role type unlocks — land in a second change, which adds their half here.

## Table of Contents

- [A type is its board's](#a-type-is-its-boards)
- [A ticket's type is its home board's](#a-tickets-type-is-its-home-boards)
- [Administering a board's types](#administering-a-boards-types)
- [Moving and removal](#moving-and-removal)
- [Where a person meets types](#where-a-person-meets-types)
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
- **`role` is `standard` or `epic`, and it never changes.** The update body has
  no `role` key, so a change is refused as an unknown key, the precedent of a
  custom field's `type`. Every type a door makes today is `standard`: the create
  body has no `role` either, and only the seeded Epic carries the epic role
  until the hierarchy ships. Nothing yet acts on the role except the move and
  removal equivalence below.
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
  from `POST /api/tasks` and `PATCH /api/tasks/:taskId`, a sentence naming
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

## Administering a board's types

- **Routes** (`api/src/routes/task-types.ts`):
  `GET /api/projects/:projectId/boards/:boardId/types`,
  `POST …/types`, `PATCH …/types/:typeId` and `POST …/types/:typeId/delete`.
  Reading is reading the project; every write is changing the project
  (`requireProjectModifier`) — the board gate labels and columns take, shared
  through `board-route-gate.ts`. Setting a *ticket's* type is an ordinary ticket
  edit behind `requireTaskAccess`.
- **Refusals** (`sendTaskTypeError`): `TYPE_NAME_TAKEN` 409 on `name`, carrying
  the board's own type in `details.type`; `TYPE_NOT_FOUND` 404;
  `TYPE_REPLACEMENT_INVALID` 400 on `replacementTypeId`; `BOARD_ARCHIVED` 409.
- **A rename** clears `systemNameKey`; a colour is stored lower-case; a
  `position` moves the type among its board's types and renumbers the rest in
  one transaction.
- **Delete names its replacement, and the choice is required.** The body is
  `{ replacementTypeId: uuid | null }`: another type of the same board, or
  null for "No type" — never a default. One transaction locks the tickets of
  that type in id order and then the project row (the order every task write
  already takes), re-points them, deletes the row and writes one
  `task_type.delete` audit row `{ typeId, name, replacementTypeId, ticketCount }`.
  No ticket gets a `type_changed`, the way deleting a label writes no history.
  It is `POST …/delete` rather than a `DELETE` with a body, the shape board
  removal took.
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
- **Removal's `move` carries the pool's types** (`rehomeBoardTaskTypes`, beside
  `rehomeBoardLabels`): a type with an equivalent on the target has its tickets
  re-pointed and is deleted; any other moves across as the same row (its id
  survives), suffixed only on a role clash. `delete` removes the types with the
  board; `archive` freezes them ([board lifecycle](board-lifecycle.md)).

## Where a person meets types

| Capability | Home | Doorways |
|---|---|---|
| A board's types | Board → Settings → **Types** (`?tab=types`, appended to the tabs) | The Type field's *Manage types…*; the type filter's *Manage types…*; Configure → *Board settings…* |
| A ticket's type | The ticket dialog's **Type** field (at the head of its right column, after an agent's work chip; part of the draft and its Save) | The mark on every card and line — so on chat ticket lists, which reuse the line — the Backlog row and search results; the board's type filter |
| Tickets of one type | The board's **type filter** (`?type=`: `all` is the absent value, `none` is untyped, else a type id of this board; kept by hand like `?assignee=`, applied in `visibleTasks` for every view) | Drawn only when the board has a type; its filtered-empty state offers *Show all types* |

- The Type field offers only the home board's types. The Create menu's ticket
  reads its chosen destination board's types, waits with *Choose a board first*
  until it has one, and a change of board or project clears the type from the
  draft, as it clears labels.
- The Type field chooses from `TaskTypeMenu`, a listbox that draws each type's
  mark (a native select cannot).
- The board's type filter is a header **menu** (`board-type-filter-action.ts`,
  `kind: 'menu'`), not a pinned control. Pinning is for a picker a menu row
  cannot stand in for, such as whose cards with avatars and a search, and a
  handful of types can be rows. So on a phone it folds into More instead of
  squeezing the board's name. On a desktop its button names the type the board
  is narrowed to and is drawn selected while it narrows. Its rows are radios
  over `?type=`, followed by *Manage types…*.

## Agents

The three agent surfaces call the same functions with the same refusals
([ticket activity](ticket-activity.md) → "The three agent surfaces mirror one
function").

- **Personal Assistant and peer builtins**: `typeId` on `ticket_create` and
  `ticket_update` (null clears). `ticket_read` says `Type: Bug (typeId=…)`;
  every `ticketLine` leads with the type (`[Bug] Login fails`); and every board
  read — `ticket_board_read`, `project_structure_read`, `project_create`,
  `ticket_board_create` — names each board's types with their ids
  (`ticket-hierarchy-lines.ts`, `formatBoardStructureLines`). The refusal
  sentences live in `ticket-refusals.ts`. No new tool ids: peer and
  `ticket.work` runs reach `typeId` through the tools they already hold.
- **MCP**: `typeId` on `nessie_task_create` and `nessie_task_update`, `types` on
  `nessie_board_get`, and `nessie_task_type_{list,create,update,delete}`
  (`boards_read` for the list, `boards_write` for the rest), each publishing
  `board.updated` as the routes do; `_delete` requires `replacementTypeId`.
- **Type administration is MCP-only among agents**, as label administration
  is: it is board administration, which the Personal Assistant leaves to the
  settings page.

## Verification

- `packages/team-admin/test/task-types-db.test.ts`: uniqueness, rename and
  reorder, the role kept out of both bodies, every creator's seed and the copy,
  the archived refusal and trigger, delete with a replacement (one audit row,
  no history), `TYPE_NOT_ON_BOARD` for another board's type and a projectless
  ticket, the move by name and role (created when missing, suffixed on a role
  clash, a default-board move re-homing nothing) and removal's `move`. The move
  and removal tests fail with the re-home calls removed.
- `packages/team-admin/test/board-source-apply.test.ts`: sync leaves `typeId`
  alone.
- `api/test/task-types-routes.test.ts` (the gates, refusals and repaint),
  `api/test/mcp-task-types.test.ts`, `worker/test/pa-tools-ticket-types.test.ts`
  and `admin/test/task-types.test.ts` (the icon table, the mark, the filter and
  a settings row's states).
- Browser, headless: `pnpm --filter @nessie/admin test:e2e:task-dialog`
  (scenarios `types` and `type-field`, shots 40–44 at 1280 and 390 px) and
  `test:e2e:agent-triggers` (the marks on the board's cards and lines).
