# Services and API

Part of [epics and ticket types](overview.md).

## 4. Services and API

Every write below is one function in `@nessie/team-admin`. The REST route, the
MCP tool and the worker builtin each call that function and none of them decides
a refusal, which is the [ticket activity](../../standards/ticket-activity.md)
layout. `project-tasks.ts` (523 physical lines), `api/src/routes/tasks.ts` (540)
and `worker/src/run/pa-tools/tickets.ts` (530) are already at the `max-lines`
ceiling, so new logic goes in new modules and those files only gain call sites.

### 4.1 Two new modules

**`packages/team-admin/src/task-types.ts`** — the board's vocabulary, modelled
line for line on `task-labels.ts`:

- `listBoardTaskTypes(db, board)` → `TaskTypeRecord[]` by `position`, each
  with a `taskCount`.
- `createBoardTaskType(db, board, input, actor)`. `TYPE_NAME_TAKEN` is decided
  by `normalizeLabelName` (reused, not copied), and a concurrent duplicate
  inserts nothing, the `createMany … skipDuplicates` pattern of
  `findOrCreateLabelOnBoard`.
- `updateBoardTaskType(db, board, typeId, patch)`. Renaming clears
  `systemNameKey`. A `position` change reorders the board's types in one
  transaction.
- `deleteBoardTaskType(db, board, typeId, { replacementTypeId })`. In one
  transaction, holding the tickets of that type (locked in id order) and then
  the project row (§3.3):
  - the replacement must be another type of the same board, or null;
  - when the deleted type is `epic`-role and any of its tickets has children,
    the replacement must be `epic`-role, else `TYPE_REPLACEMENT_INVALID {
    epicsWithChildren }` (rule H6);
  - when the replacement is `epic`-role and any ticket of the deleted type has
    a parent, it is refused `TYPE_REPLACEMENT_INVALID { ticketsWithParent }`
    (rule H3);
  - then `UPDATE tasks SET type_id = $replacement WHERE type_id = $deleted`,
    then the row is deleted, then one audit row `task_type.delete
    { typeId, name, replacementTypeId, ticketCount }` is written.

  Per ticket there is no `type_changed`, the same way a label delete writes no
  history.
- `seedBoardTaskTypes(tx, board, from?)`. It writes the §3.4 seed, or copies
  `from`'s types (name, key, role, colour, icon, position). It is called by
  every board creator, **inside the transaction that creates the board**, so no
  board is ever committed without its types:
  - `createProjectForUser`. Its single nested `prisma.project.create`
    (`project-structure.ts:402-423`) becomes a `$transaction` of that create
    plus the seed.
  - `seedDefaultBoard` (`board-structure.ts:70`), which already takes `tx`.
  - `createBoard` (`board-structure.ts:200`), whose `board.create` joins the
    seed in a `$transaction`. `copyColumnsFromBoardId` now also copies that
    board's types, so a board made from another starts with its vocabulary.
    Its source read (`boardInclude`) gains `taskTypes` for that.

  Nested creates are not used for this: `TaskType`'s composite board relation
  plus its own project relation is the shape `TaskLabel` never nests either.

  A test board built with a bare `prisma.board.create` has no types and needs
  none.
- `findOrCreateTaskTypeOnBoard(tx, board, type)` and `rehomeTaskType(tx, task,
  board, by)`: types follow a moved ticket the way labels do. The equivalent on
  the destination is the type with the **same normalised name and the same
  role**. When the destination has none, one is created with the same name,
  colour, icon, role and key. When a same-named type of the *other* role holds
  the name, the incoming type takes the name `"<name> (<source board>)"`.

  A single ticket's move writes one `type_rehomed` event. Matching on role as
  well as name is what keeps an epic an epic across a move. Name alone would
  turn a moved epic into a Standard ticket wherever a board has a Standard type
  called "Epic".
- `rehomeBoardTaskTypes(tx, from, to)`: the `rehomeBoardLabels` pass for
  `removeBoard`'s `move`, with the same name-and-role equivalence.

**`packages/team-admin/src/task-hierarchy.ts`** — the only writer of
`parentTaskId` and the only reader that joins children:

- `planTaskHierarchy(db, current, patch)`. An unlocked pre-check of rules
  H2–H8 (§3.3) against the state after the patch: the ticket's type role after
  the patch, its parent after the patch, whether it has children, and the
  parent's board, role and openness. It returns a typed error or a plan. It
  runs **before** any provider write-back, the way `planTaskLabels` does, so a
  refusal never follows a write that already reached Jira.
- `lockAndCheckTaskHierarchy(tx, projectId, plan)`. Locks the rows it will
  write in id order, then the project row: the order every task `UPDATE`
  already takes through the trigger (§3.3). It then re-reads what `plan`
  validated and throws the same typed error when a concurrent write changed it.
  Both functions run one pure validator over loaded facts, so the pre-check
  and the locked check cannot drift.
- `recordHierarchyEvents(tx, …)` writes `type_changed` / `parent_changed` with
  `taskEventAuthorship`.
- `listEpicSummaries(db, board, epicIds, { isReadable })` returns
  `EpicSummary[]`.
  - It returns only the ids that are epic-role tickets of that board's pool
    (`boardTaskPoolWhere`), so a stale or foreign id never comes back.
  - It loads their children's `{ id, status, runId }` and asks `isReadable` of
    each, so a count never reveals a ticket the viewer could not open.
  - `isReadable` is a callback, the precedent `searchProjectTasks`' own
    `options.isReadable` set. The viewer rule itself —
    `canUserReadRunDerivedRecord` (`api/src/services/run-derived-read.ts`) —
    lives in the API, and `@nessie/team-admin` must not import it.
  - `listBoardTasksForUser` (`api/src/services/tasks.ts:65-79`) builds the
    callback from the rule it already applies to the board's cards after the
    cap, and passes it in.

### 4.2 The ticket writers

| Writer | Change |
|---|---|
| `createProjectTask` (`project-tasks.ts:162`) | Takes `typeId?` and `parentTaskId?`. The type must be on the landing board (`resolveTaskHomeBoard`, else `TYPE_NOT_ON_BOARD`, the `LABEL_NOT_ON_BOARD` shape). The parent goes through `planTaskHierarchy` / `lockAndCheckTaskHierarchy`. `created`'s payload gains `typeId` and `parentTaskId`. A board-unaware writer (agent run, trigger, mailbox) passes neither and writes an untyped, parentless ticket, exactly as today. |
| `updateProjectTask` (`project-task-update.ts:38`) | Takes `typeId?: string \| null` and `parentTaskId?: string \| null`. `planTaskHierarchy` runs beside `planTaskLabels`, before write-back. Inside the transaction it calls `lockAndCheckTaskHierarchy`, writes, and records `type_changed` / `parent_changed`. Neither goes upstream in v1 (§6.6). |
| `moveProjectTaskToColumn` (`project-task-move.ts:98`) | A board change is **`resolveTaskHomeBoard(existing).id !== column.board.id`**, not the raw `existing.boardId !== column.board.id` at `:210`. The raw test is true for a null-`boardId` ticket moving between columns of its own default board: harmless for labels, but it would wrongly detach that ticket from its epic. On a real board change, three things happen: <br>• An epic with children is refused `EPIC_HAS_CHILDREN { count }`. <br>• A child leaves its epic: `parentTaskId = null` and `parent_changed { reason: 'moved_board' }`, and the result says so. <br>• `rehomeTaskType` runs beside `rehomeTaskLabels` (`:275`). <br>All of this happens in the move's transaction, under the lock it already takes. |
| `setProjectTaskIteration` (`project-tasks.ts:459`) | Refuses an epic, `EPIC_NOT_IN_ITERATION` (H8). The Backlog's sprint select and the Personal Assistant's `ticket_iteration_set` both reach this refusal. `createProjectTask` refuses an `iterationId` beside an epic type, and `updateProjectTask` clears the iteration when a ticket becomes an epic. |
| `transitionProjectTask`, `assignProjectTask`, `archiveProjectDoneTasks` | Unchanged. An epic's status is its own (§1). Archiving a done epic leaves its children where they are, and the list keeps drawing it above them (§5.5). |
| `removeBoard` (`board-lifecycle.ts:16`) | `move` runs `rehomeBoardTaskTypes` beside `rehomeBoardLabels`. The whole pool moves, so every tree moves intact and H4 still holds. The move also clears any `parentTaskId` that points outside the moved pool. That is a no-op for every tree H4 keeps; it drops a stale April link (§3.4 step 4) before an archived board's tickets become editable again. `delete` removes the pool with its types (cascade). `archive` freezes types with the board (§3.4 step 7). |
| Inbound sync (`board-source-apply.ts`) | Unchanged in v1. It writes named columns and never `typeId` or `parentTaskId`, so a person's type and epic on a mirrored ticket survive every sync (§6.6). A test pins that. |

There is still no per-ticket delete. Tickets are deleted only by `removeBoard`
with `delete`, which takes the whole pool, so the `SetNull` on `parentTaskId`
never orphans a live child in v1.

### 4.3 Routes

| Route | Gate | Function |
|---|---|---|
| `GET /api/projects/:projectId/boards/:boardId/types` | `isProjectAccessibleToActor` | `listBoardTaskTypes` |
| `POST …/boards/:boardId/types` | `requireProjectModifier` | `createBoardTaskType`, 409 `TYPE_NAME_TAKEN` |
| `PATCH …/boards/:boardId/types/:typeId` | `requireProjectModifier` | `updateBoardTaskType` |
| `POST …/boards/:boardId/types/:typeId/delete` | `requireProjectModifier` | `deleteBoardTaskType`, body `DeleteTaskTypeBodySchema` |
| `POST /api/tasks`, `PATCH /api/tasks/:taskId` | unchanged (`canAccessProject`, `requireTaskAccess`) | `typeId`, `parentTaskId` carried through |
| `GET /api/projects/:projectId/boards/:boardId/tasks` | unchanged | response gains `epics` (§4.4) |
| `GET /api/tasks/:taskId` | unchanged | detail gains `parent`, `progress` |
| `GET /api/tasks/search` | unchanged | query gains the §3.5 filters |

- **Delete is a `POST …/delete`, not a `DELETE` with a body.** The replacement
  is a required choice, and a body on `DELETE` is the shape the board-removal
  work replaced with `POST …/remove`.
- **Type administration uses the board gate** (`requireProjectModifier`),
  exactly as columns and labels do. **Setting a ticket's type or epic uses the
  ticket gate** (`requireTaskAccess`), as any other ticket edit does.
- The routes live in a new `api/src/routes/task-types.ts`, registered in
  `register-api-routes.ts`. `sendTaskTypeError` maps the codes:
  - 404: `TYPE_NOT_FOUND`
  - 409: `TYPE_NAME_TAKEN`, `EPIC_HAS_CHILDREN`
  - 400: every other hierarchy or replacement refusal, with `error.field`
    naming the body key (`typeId`, `parentTaskId`, `replacementTypeId`) so the
    dialog puts the sentence on the field.

### 4.4 Reads

- **Board read.** The viewer filter is not in `@nessie/team-admin`. Today
  `listBoardTasks` (`board-placement.ts:218`) returns the pool, and the API's
  `listBoardTasksForUser` (`api/src/services/tasks.ts:65-79`) drops the cards
  `canUserReadRunDerivedRecord` refuses. That wrapper, which the route and
  `nessie_board_get` both call, now does three things:
  1. filters the cards as today;
  2. collects the ids of the epic-role cards left and their distinct
     `parentTaskId`s;
  3. calls `listEpicSummaries` with the same rule as its `isReadable`, and
     returns `epics` beside `tasks`.
  - An epic outside `tasks` still arrives as a summary. Its column is resolved
    on this board, and it passes the viewer's readability filter. That covers
    a scrum board narrowed to the active iteration, the 500-card cap and a
    future board filter.
  - This is what lets a child's card name its epic, and the list draw an epic
    the read itself left out (§5.5).
  - One extra `findMany` plus one children read, bounded by the board.
- **Ticket detail.** `GET /api/tasks/:taskId` (`api/src/services/tasks.ts`,
  beside `boardPlacement`) adds:
  - `parent`: the epic's summary, when the viewer may read it; otherwise
    null, the same answer as "no parent";
  - `progress` for an epic.
- **Children and pickers reuse the human search.** The chain is:
  1. `GET /api/tasks/search` (`api/src/routes/tasks.ts:193`);
  2. `searchTasksForUser` (`api/src/services/tasks.ts:126`), which adds the
     viewer's entitlement — `listAccessibleProjectIds` and the run-derived
     `isReadable` filter;
  3. for `fulltext`, `searchProjectTasks` (`project-task-search.ts:160`). It
     already takes `boardId`, `includeArchived` and keyset pages through
     `TicketSearchFilters`.

  Today the route forwards only the text and the page, so the changes are:
  - `TicketSearchFilters` gains `typeId`, `isEpic` and `parentTaskId`;
  - the route forwards them and `boardId` / `includeArchived`, with `query`
    optional when a filter is present (§3.5);
  - `semantic` goes to `searchProjectTasksHybrid`, which takes no filters, so
    a semantic request naming one is refused 400
    `SEARCH_FILTERS_FULLTEXT_ONLY` rather than quietly answering unfiltered.

  The global search box keeps its behaviour, because it sends no filters.
  - An epic's "Tickets in this epic" list is
    `?parentTaskId=<epic>&includeArchived=true`.
  - The epic picker is `?boardId=&isEpic=true`, with or without text.
  - *Add existing* is `?boardId=&isEpic=false&parentTaskId=none`.
  - The Personal Assistant's `ticket_read`, `ticket_list` and `ticket_search`
    call the same function (§6.1).
  - There is no new list endpoint, so there is no second visibility rule to
    keep in step (Rule zero §4).
- `listProjectTasks` (the Backlog's `GET /api/tasks?project=`) returns `type`
  on each record through `projectTaskInclude`, and nothing else changes there.
- **An id never confirms a ticket exists.** The ticket-activity access rule
  also covers `parentTaskId`. A `parentTaskId` projects only when it names a
  **readable, epic-role ticket of the child's own board**. Anything else
  projects as null in every read that shows the child — board read, detail,
  search, the tools — and the child sits at the top level of the viewer's
  tree. That covers:
  - an epic the viewer may not read (a restricted run's ticket, say);
  - a stale April link;
  - anything a future bug might write.

  Each read does this with the rule it already holds:
  - the board read nulls every `parentTaskId` whose epic did not come back in
    `epics`;
  - `getTask` and `searchTasksForUser` resolve the distinct parent ids on
    their page through the same `listEpicSummaries`, with the same
    `canUserReadRunDerivedRecord` callback, once per page.

### 4.5 History and realtime

- `type_changed`, `parent_changed` and `type_rehomed` are history only. They
  are written with `recordTaskEvent`, but they are not in
  `TICKET_TRIGGER_EVENT_TYPES`, so they enqueue no dispatch (§6.4).
- `task.updated` already goes out from the task routes and `nessie_task_*`.
  Nothing new is needed for a ticket's own type or epic. An epic's progress
  changes when a child changes, and the board and dialog reads refetch on
  `task.updated` through `taskKeys.all`.
- Type create, rename, recolour, reorder and delete publish
  `board.updated { projectId }` (`publishProjectBoardUpdated`), as a label
  change does, because cards repaint. `board.updated` already invalidates
  board definitions, sources and labels, and it gains the types key.
- Every payload stays ids-only. No type name or ticket title ever rides a frame
  (the [inert-notification rule](../../standards/horizontal-scaling/storage-and-realtime.md)).

### 4.6 What this deliberately does not do

- **No derived epic status.** Moving the last child to Done does not move the
  epic, because a status change nobody made would write a `column_entered`
  that ticket work reads (§6.4).
- **No cascade on close.** Cancelling or archiving an epic leaves its children
  as they are.
- **No "move an epic with its tickets"** across boards (§2 question 4).
- **No write-back of type or epic** to a provider in v1 (§6.6).
