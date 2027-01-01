# Ticket types and epics

**Scope:** Board-scoped `TaskType`, single-level epics (`Task.parentTaskId`), lock ordering, admin routes, board moves/removals, reads, Kanban/List/dialog UI, and agent surfaces.
**Gate:** `test:e2e:task-dialog`, `test:e2e:board-list`, `test:e2e:agent-triggers`, `test:e2e:epics`, `test:e2e:ticket-grouping` (with `DATABASE_URL`; `NESSIE_TICKET_GROUPING_ARTIFACTS_DIR` keeps shots).

## A type is its board's

- `TaskType` belongs to one board (same pattern as `TaskLabel`): unique by `normalizeLabelName`, denormalised `projectId` pinned via composite FK, cascades with board.
- Seeded in board-creation tx with **Bug, Feature, Epic** by `createProjectForUser`, `seedDefaultBoard`, `createBoard` (`copyColumnsFromBoardId` copies source board's types in order). Bare `prisma.board.create` has none.
- `systemNameKey` translates via `taskTypes.system.*` / `taskTypeName` (`Board.systemNameKey` precedent) until first rename (clears permanently; suffixed names never carry one).
- `role` is `standard` | `epic`, immutable (omitted from update body → unknown-key refusal).
- Colour = lower-case `#rrggbb` (`LabelColorSchema`); mark = 12 semantic meanings (`TASK_TYPE_ICONS` → exhaustive `TASK_TYPE_ICON_MARKS` → `TaskTypeMark`, surface-mixed hex + `--tx` glyph + translated aria/tooltip).

## A ticket's type is its home board's

- `Task.typeId` nullable (`null` = No type; no default/backfill). Home board = `resolveTaskHomeBoard` (`Task.boardId ??` default board; projectless = none).
- Checked in 3 places in `task-types.ts`: `refuseTaskTypeOffBoard` (pre-write / pre-write-back, like `planTaskLabels`), `lockTaskForTypeChange` (under ticket row lock), `catchTaskTypeOffBoard` (`P2003` FK race). All refuse `TYPE_NOT_ON_BOARD` (400 on `typeId`; tool sentences name `ticket_board_read` / `nessie_task_type_list`).
- Emits `type_changed { from, to }` (`TypeChangedTaskEventPayloadSchema`, non-changes silent) and `typeId` on `created`. Neither `type_changed` nor `type_rehomed` is in `TICKET_TRIGGER_EVENT_TYPES`.
- Mirrored tickets: inbound `applyInboundItem` never writes `typeId`/`parentTaskId`; write-back never sends them upstream.

## The hierarchy

One-level epic tree (`Task.parentTaskId`). Separate from [dependencies](ticket-numbers-and-dependencies.md#dependencies). `packages/team-admin/src/task-hierarchy.ts` runs pure `judgeTaskHierarchy` twice (`planTaskHierarchy` unlocked pre-write-back, `lockAndCheckTaskHierarchy` under locks) across create, update, `setProjectTaskIteration`, `detachForBoardMove`, type delete, removal move, and `groupProjectTask`.

| Rule | Constraint | Code | HTTP / field |
| --- | --- | --- | --- |
| H1 | Ticket never its own parent | `tasks_parent_not_self` CHECK | — |
| H2 | Parent must be epic | `PARENT_NOT_EPIC` | 400 `parentTaskId` |
| H3 | Epic cannot sit in an epic | `EPIC_CANNOT_HAVE_PARENT` | 400 `parentTaskId` / `typeId` |
| H4 | Same home board | `PARENT_OTHER_BOARD` | 400 `parentTaskId` |
| H5 | New epic open (not archived/failed/cancelled) | `PARENT_CLOSED` | 400 `parentTaskId` |
| H6 | Epic holding children keeps epic type / board | `EPIC_HAS_CHILDREN` (`count`) | 409 `typeId` / `columnId` |
| H7 | Need board + readable epic (`parentReadable`) | `TYPE_NOT_ON_BOARD` / `PARENT_NOT_FOUND` | 400 `typeId` / `parentTaskId` |
| H8 | Epic cannot sit in sprint | `EPIC_NOT_IN_ITERATION` | 400 `iterationId` |

- Unreadable, invalid, or missing epic all return `PARENT_NOT_FOUND`. Becoming an epic in one patch with `parentTaskId: null` passes (and silently clears sprint); `typeId` alone fails H3. Sprint create/change of epic fails H8.
- Wire (`sendTaskActivityError`): code, `taskHierarchyRefusalSentence`, `field`, `details: { field, count? }`; admin localizes via `taskHierarchy.*`.
- History: `parent_changed { from, to, reason? }` (`ParentChangedTaskEventPayloadSchema`, `reason: 'moved_board'`), history-only. Spawn-era links on archived boards are inert (projected null; cleared on removal's move).

## The lock

Local comment writes and shared-board discussions lock the project and try the ticket without waiting. Board edits, sharing changes, Sentry intake, shared tickets and discussions lock the project before the board and grant. Board settings and sharing writes use at least `FOR NO KEY UPDATE` on the project so a sandbox verifier can finish its ticket write before they take the board. Verification writes take the project write lock up front so concurrent checks never both hold a shared lock and wait to upgrade. The Done guard and scratch ticket handler lock the ticket project first, then the sandbox project and board, and recheck the target. If sandboxes point to other projects, a busy link to a lower project ID fails closed to break possible cycles. A scratch check releases its locks between up to four attempts. If the sandbox stays busy, the endpoint returns HTTP 423 with `x-nessie-sandbox: busy`. Pool and transaction timeouts follow the same retry policy. The Eval stays pending. Active delivery checks can retry on the same revision. Standalone deployment probes only check the revision, so a standalone ticket needs another explicit verification. No failure or completion is inferred. Shared ticket and comment writes take the exclusive project lock up front. Each attempt to edit an existing shared ticket or access its discussion rechecks the grant and ticket pool. Readers can overlap. If a board move holds the ticket, they release the project before waiting and retry only lock acquisition. This also lets project-first archives and default changes finish. Provider calls stay outside the transaction.

- Take ticket row + named epic row `FOR UPDATE` in id order (`lockTaskRows`), **then** project row (`lockTaskRowsThenProject`, matching `tasks_protect_archived_board`). Prevents `40P01` deadlock with FK share lock on epic row.
- Update runs `lockTaskHierarchyRows` before type change's row lock so all rows lock in id order. Sprint setter and move lock ticket row then project.

## Administering a board's types

- Routes (`api/src/routes/task-types.ts`, shared `board-route-gate.ts`): `GET/POST /api/v1/tasks/projects/:projectId/boards/:boardId/types`, `PATCH …/types/:typeId`, `POST …/types/:typeId/delete`. Writes need `requireProjectModifier`; ticket type edit needs `requireTaskAccess`.
- Refusals (`sendTaskTypeError`): `TYPE_NAME_TAKEN` (409 on `name`, `details.type`), `TYPE_NOT_FOUND` (404), `TYPE_REPLACEMENT_INVALID` (400 on `replacementTypeId`, `details.epicsWithChildren` / `ticketsWithParent`), `BOARD_ARCHIVED` (409).
- Rename clears `systemNameKey`; colour lower-cased; `position` renumbers in 1 tx. Types settings uses pencil Edit + `SortableSettingsList` (refetch completes before releasing proposed order).
- Delete (`POST …/delete`, body `{ replacementTypeId: uuid | null }`, required): locks affected tickets in id order then project row, re-points (enforces H3/H6; clears sprint per H8), deletes row, writes 1 `task_type.delete` audit row `{ typeId, name, replacementTypeId, ticketCount }` (no `type_changed` history). `epicsHoldingTickets` drives epic-only replacement options in UI.
- Archived board types frozen by `BOARD_ARCHIVED` + `task_types_protect_archive` trigger (`protect_archived_board_structure`). Every write emits `board.updated { projectId }` (`publishProjectBoardUpdated`, ids only; refreshes `projectKeys.types(projectId)` + cards).

## Moving and removal

- Move by name **and** role (`findOrCreateTaskTypeOnBoard`): creates missing destination type with same metadata/system key. Role clash suffixes `"<name> (<source board>)"` (`2`, …) with no `systemNameKey`.
- `moveProjectTaskToColumn` resolves home board under lock (`lockTaskHomeBoard`). Default-board ticket moving within own board writes `boardId` only (no rehome). Real move runs `rehomeTaskType`, `rehomeTaskLabels`, `type_rehomed { fromBoardId, toBoardId, from, to }`, and `detachForBoardMove` (`parent_changed` w/ `moved_board`, returns `leftEpicId`). Epic with children stays (`EPIC_HAS_CHILDREN` on `columnId`).
- `updateBoard` changing default board materialises all `boardId: null` tickets to old default under project lock (preserves H4).
- Board removal: `move` runs `rehomeBoardTaskTypes` beside `rehomeBoardLabels` (merges equivalents, moves unique rows keeping IDs, clears external stale `parentTaskId`); `delete` drops types; `archive` freezes ([board lifecycle](board-lifecycle.md)).

## Reads

`packages/team-admin/src/task-hierarchy-reads.ts` is sole joiner of epic children; readability passed via caller callback (`canUserReadRunDerivedRecord` / `taskReadableBy`, `searchProjectTasks`'s `isReadable`).

- `projectReadableParents` / `withBoardEpics`: project `parentTaskId` only for readable epic-role tickets on child's own home board (else `null`).
- `BoardTasksResponse.epics` (`EpicSummary`): epics in cards + epics referenced by cards (incl. sprint/cap-omitted), with `progress { total, done }` (`total` excludes cancelled, `done` includes archived done; readable children only). 2 reads for epics + 1 children + 1 pins.
- Detail (`GET /api/v1/tasks/:id`, `nessie_task_get`, `describeTaskPlacement`): adds `parent` and `progress`.
- `GET /api/v1/tasks/search` takes `boardId`, `typeId` (`none`), `isEpic`, `parentTaskId` (`none`), `includeArchived` (filters alone valid; combines with `ticket-search-match.ts`). Naming an epic requires `canListEpicTickets` (else empty) and sorts by `parentPosition ASC NULLS LAST, id ASC` (same cursor rank). Ranked/semantic search stays on `GET /api/v1/messaging/search`.

## Where a person meets types and epics

- **Doorways:** Types admin = Board → Settings → **Types** (`?tab=types`, via *Manage types…* / Board settings); Type field (`TaskTypeMenu`) & Epic field (`TaskEpicField`, pushes `?task=`) in ticket dialog; board filter `?type=all|none|<id>` (`board-type-filter-action.ts`, `kind: 'menu'`, applied in `visibleTasks` like `?assignee=`, desktop shows name, phone folds into More); *Tickets in this epic* (`TaskEpicChildrenSection`, 25/page, `new-in:<epicId>` draft key, `Add existing…` via `TicketSearchPicker`, `Remove from epic`, Move up/down; writes child immediately); List view (`?view=list`). Create menu clears type/epic/labels on board/project change; creating epic drops active sprint (H8); `task.updated` refreshes open dialogs.

### Selecting a ticket

Epic and dependency pickers withdraw previous rows as soon as the text changes.
Only the current search can offer a ticket, including during the typing delay.
An empty search can list the board. A single letter asks for more text, and a
single digit searches for that number. Enter on a pending or unmatched search
must leave the current epic and its tickets unchanged. If the search fails,
Retry repeats it in place with the same text. The picker offers no tickets
until the read succeeds. On web, Retry returns focus to the search field.

Failed, cancelled and archived epics remain visible in the parent picker
with the reason they cannot be selected. Their own ticket lists keep links
and allow removal for editors. Adding or reordering would submit a closed
parent, so those actions are absent. A done epic can still take tickets
until it is archived.

### Retrying the tickets in an epic

On web, iOS and Android, Retry on the initial read requests the first page.
If a later page fails temporarily, keep the loaded rows and retry the same
cursor. An access refusal hides the rows and requires a fresh first page.
After a child joins or leaves, read the epic's progress again. A fresh first
page replaces the rows in order. Only an appended page excludes IDs already
on screen. The `epic-retry` and `epic-denied` ticket dialog scenes exercise
both recovery paths. The native Projects checks cover replacement and overlap.

Use the arrows in the epic dialog or the ticket's menu on mobile to swap
adjacent loaded tickets. Move up puts this ticket before its predecessor.
Move down puts the next ticket before this one. Never append past an unread
page. Reread the visible pages with fresh cursors after the write. If a move
fails, the web dialog shows the error beside the ticket the person chose.

## The List view

- `BoardListView` (`?view=list`, no drag): `buildBoardListTree` orders top-level by column + board read, children by `parentPosition` then id (unranked after ranked). Omitted/unmatched epics render muted as context rows (*Shown for the tickets under it*).
- Collapse store: `nessie.board.<boardId>.collapsed-epics` (`useCollapsedEpics`, guarded storage; filters temporarily expand). Coarse pointer 44 px targets; `<40rem` container shows mark, title, column only.

## Empty filtered boards

In Cards, Lines and List, a nonempty board with no matches names the active filter. With both type and assignee selected, say that no card matches both. Either filter may have matches on its own. Offer one reset per active filter and preserve the other filter and view on web, iOS and Android.

## Cards and lines

- `projectKanbanGroups` projects an epic into every column holding visible children (empty epic in own column; filtered/sprint-omitted as context header; archived children in Archived group under Show archived). Separate collapse state per column projection.
- **Header order:** Right-hand handle reorders within same column (cross-column refused). `POST /api/v1/tasks/:taskId/epic-column-order` takes column + readable `beforeTaskId` (null appends) and materializes contiguous epic blocks incl. undisclosed siblings.
- **Drag copy:** Inert copy at original dimensions rides shared overlay portal with grabbed grip offset.
- **Placement lock (`withLockedBoardTaskPool`):** Discover source/dest pools, lock rows in id order, lock project, recheck pools. Local-only/header orders refuse after 5 pool changes; post-provider success (`{ok:true}`) retries discovery until stable without repeating provider call (native `null` keeps bounded refusal). Provider transitions stay outside tx locks.
- **Drop & grouping:** Dropping child outside epic detaches (accent marker / dashed empty slot); dropping on epic header/body/children attaches + moves stage if cross-column. Holding over standard ticket center **550 ms** highlights grouping; `POST /api/v1/tasks/:taskId/group` (`parentTaskId`, optional `beforeTaskId` → `groupProjectTask`) locks both tickets + dest siblings in id order then project (retries on new sibling), promotes target to built-in Epic (or first epic-role type), clears target sprint, attaches + orders atomically. `Task.parentPosition` separate from column placement (cleared on detach/reparent via normal edit). Standalone cards reuse `EpicChip` + `EpicProgressCount`.

## Ticket work and Agents

- All types incl. epics support ticket work; `typeIds` checked before pickup assignment and under lock ([ticket work](ticket-work.md)).
- **PA / peer builtins:** `typeId`/`parentTicketId` on `ticket_create`/`ticket_update` (`null` clears); `ticket_read` prints `Type: Bug (typeId=…)` / `Epic: … (ticketId=…)` or progress + first 20 children; `ticket_search` filters `typeId`/`isEpic`/`parentTicketId` (`none`); `ticket_move` notes detach; `ticket_iteration_set` refuses epic. `ticketLine` prefixes `[Bug] Login fails`; board reads (`ticket_board_read`, `project_structure_read`, `project_create`, `ticket_board_create`) list types (`ticket-hierarchy-lines.ts`, `formatBoardStructureLines`, `ticket-refusals.ts`). Peer + `ticket.work` reuse existing tools.
- **MCP:** `typeId`/`parentTaskId` on `nessie_task_create`/`nessie_task_update`; `types`/`epics` on `nessie_board_get`; `parent`/`progress` on `nessie_task_get`; note on `nessie_task_move`; `nessie_task_type_{list,create,update,delete}` (`boards_read`/`boards_write`, `_create` takes `role`, `_delete` requires `replacementTypeId`). Type admin is MCP-only among agents.
- **Alias:** `ticket_create` parses `parentTicketId` and `parentTaskId` as one argument (`CREATE_TICKET_ALIASES` in `@nessie/schemas`; differing values refused). Unreadable epic → `PARENT_NOT_FOUND`.

## Verification

- Unit/DB: `packages/team-admin/test/{task-types-db,task-hierarchy-db,task-hierarchy-races-db,task-hierarchy-reads-db,board-source-apply}.test.ts`; `api/test/{task-epics-migration,task-epics-routes,mcp-task-epics,task-types-routes,mcp-task-types}.test.ts` (checks `SEARCH_FILTERS_FULLTEXT_ONLY`); `worker/test/db/{ticket-trigger-dispatch,ticket-work-epics}.test.ts`; `worker/test/{ticket-trigger-decision,pa-tools-ticket-epics,pa-tools-ticket-types}.test.ts`; `packages/schemas/src/__tests__/task-hierarchy.test.ts` + `task-events.test.ts`; `admin/test/{board-list-tree,task-types}.test.ts`, `admin/test/epic-list-storage-and-refusals.test.tsx`.
- Headless E2E: `pnpm --filter @nessie/admin test:e2e:task-dialog` (`types`, `type-field`, `epic`, `child`, `types&epics=1`), `test:e2e:board-list`, `test:e2e:agent-triggers`, `DATABASE_URL=… test:e2e:epics` (`admin/e2e/project-usability/epics.mjs`), `DATABASE_URL=… pnpm --filter @nessie/admin test:e2e:ticket-grouping`.
