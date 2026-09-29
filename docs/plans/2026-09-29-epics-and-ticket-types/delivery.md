# Delivery

Part of [epics and ticket types](overview.md).

## 7. Delivery

### 7.1 Three pull requests, each a capability a person can reach

| PR | Capability | Migration | Reachable through |
|---|---|---|---|
| **A — Ticket types** | Board-owned types, seeded; set on a ticket; shown everywhere; filtered; managed; followed across boards; agent and MCP parity. | `<ts>_task_types`: §3.4 steps 1, 2, 3 (the `type_id` column and its index only), 6 and 7. | Board → Settings → Types; the dialog's Type; marks on cards, lines and search; the type filter. |
| **B — Epics** | The hierarchy rules; the dialog's Epic field and *Tickets in this epic*; card chips and progress; the List view with its tree; the ticket-work epic skip; agent and MCP parity. | `<ts>_task_epics`: the `parent_task_id` index, the CHECK, and clearing the April links (§3.4 steps 3–5). | Configure → List; the epic's dialog; a child's Epic field. |
| **C — Sources map types and parents** | Jira, GitHub and Linear types and parents mirrored under H2–H4 (§6.6). | Its own (`task_types.source_id` / `external_id`). | The source's field mapping. |

C gets its own short design pass after B ships and is not part of this build.
Each of A and B ships with its surface in the same PR (Rule zero). Neither is
"the API exists".

Each PR is built the way the labels work was: a contract wave the orchestrator
lands alone, then up to three implementers in parallel, then an integration
wave. Every implementer works in its own worktree on the PR's branch family
and owns an **exclusive** file list. A file it needs outside the list is
reported to the orchestrator, never edited.

Standing rules for every implementer:

- commit and push every turn, and never `git add -A`;
- extend Prisma fakes in the same commit as the query they model;
- a DB-backed test proves it fails without the fix at least once, and the
  commit says so;
- every user-visible string goes into all seven locales;
- nothing grows past `max-lines` — split along a seam first.

### 7.2 PR A — ticket types

**Wave A0 (orchestrator):**

- `api/prisma/schema.prisma` — §3.1, `Task.typeId`
- `api/prisma/migrations/<ts>_task_types/migration.sql`
- `packages/schemas/src/task-types.ts`, `index.ts`
- `packages/schemas/src/task-records.ts` — `type` on `TaskRecord`
- `packages/schemas/src/task-events.ts` — `type_changed`, `type_rehomed`
- `api/src/contracts/tasks-board.ts` — `typeId` on create and update
- `packages/team-admin/src/project-task-records.ts` — `type` in
  `projectTaskInclude` and the mapper
- every hand-built `TaskRecord` gains `type: null` in the same commit, so the
  typecheck gate stays green. `grep -rn "parentTaskId: null"` finds them:
  `admin/e2e/{task-dialog,overlay-layer,agent-triggers}/fixture.tsx`,
  `admin/e2e/read-cache/fixtures.mjs`,
  `admin/e2e/project-usability/rich-assignees.mjs`,
  `admin/e2e/board-removal/run.mjs` and `api/test/tasks-move.test.ts`

**Wave A1:**

*Agent S — server:*

- `packages/team-admin/src/task-types.ts` (new), `index.ts`
- `packages/team-admin/src/project-tasks.ts` — create: `typeId` (call site only)
- `packages/team-admin/src/project-task-update.ts` — `typeId`, `type_changed`
- `packages/team-admin/src/project-task-move.ts` — `rehomeTaskType`,
  home-board comparison
- `packages/team-admin/src/board-lifecycle.ts` — `rehomeBoardTaskTypes`
- `packages/team-admin/src/board-structure.ts`, `project-structure.ts` —
  `seedBoardTaskTypes` at the three creators
- `packages/team-admin/src/task-activity-realtime.ts` — `board.updated` on
  type writes
- `api/src/routes/task-types.ts` (new), `register-api-routes.ts`
- `api/src/routes/tasks.ts` — pass-through only
- tests: `packages/team-admin/test/task-types-db.test.ts` (new),
  `api/test/task-types-routes.test.ts` (new), and additions to the move,
  board-lifecycle and board-source-apply tests

*Agent U — admin:*

- `admin/src/components/shared/TaskTypeMark.tsx`, `task-type-icon-marks.ts` (new)
- `admin/src/components/primitives/icons/registry.ts` — new drawings
- `admin/src/components/shared/LabelColorPicker.tsx` →
  `ColorSwatchPicker.tsx` (rename, callers updated)
- `admin/src/facades/task-types/hooks.ts` (new), `facades/projects/keys.ts`
- `admin/src/facades/agents/realtime.ts` — `board.updated` → types key
- `admin/src/pages/project/BoardSettingsPage.tsx`,
  `settings/TypesSettingsSection.tsx` (new)
- `kanban/TaskTypeField.tsx` (new), `TaskDialog.tsx` (placement; split
  `TaskDialogMeta.tsx` first if needed)
- `kanban/KanbanCard.tsx` — marks
- `pages/project/ProjectBacklogTab.tsx`, `features/search/search-result-items.ts`
  and its row — the mark
- `kanban/BoardTypeFilter.tsx`, `board-type-filter.ts` (new)
- `pages/project/useBoardChrome.ts`, `ProjectView.tsx` — filter in the header
- `admin/src/i18n/locales/*/projects.json` — all seven
- `admin/test/*` — filter parse and match, the icon map is exhaustive, the
  mark's accessible name, settings row states
- `admin/e2e/task-dialog/*` — scenarios `types`, `type-field`
- `admin/e2e/agent-triggers/fixture.tsx` — marks on the `board` scenario

*Agent T — tools:*

- `packages/runtime/src/builtin-ticket-tools.ts` — `typeId` on create and
  update, descriptions
- `worker/src/run/pa-tools/tickets.ts` — call sites only
- `worker/src/run/pa-tools/ticket-hierarchy-lines.ts` (new) — `Type:` line
- `ticket-context.ts` — `ticketLine` prefix
- the `formatBoardStructureLines` module — types per board
- `api/src/mcp/tools/boards.ts` — `typeId`, and `types` on `nessie_board_get`
- `api/src/mcp/tools/task-types.ts` (new), `api/src/mcp/server.ts`
- tests: `worker/test/pa-tools-ticket-types.test.ts`,
  `api/test/mcp-task-types.test.ts` (new)

**Wave A2 (orchestrator):** the §7.5 documents for types, the browser
verification in §7.4, and the PR.

### 7.3 PR B — epics

**Wave B0 (orchestrator):**

- `api/prisma/migrations/<ts>_task_epics/migration.sql`,
  `api/prisma/schema.prisma` — `@@index([parentTaskId])`
- `packages/schemas/src/task-records.ts` — `EpicProgress`, `EpicSummary`,
  `BoardTasksResponse.epics`, `TaskDetailRecord.parent` / `.progress`
- `packages/schemas/src/task-events.ts` — `parent_changed`
- `packages/schemas/src/ticket-triggers.ts` — `epic_ticket` and its sentence
- `api/src/contracts/tasks-board.ts` — `parentTaskId`,
  `SearchTasksQuerySchema` filters
- every stubbed board read gains `epics: []` in the same commit (the fixture
  suites that answer `GET …/boards/:boardId/tasks`)

**Wave B1:**

*Agent S — server:*

- `packages/team-admin/src/task-hierarchy.ts` (new) — with `planTaskHierarchy`
  and `lockAndCheckTaskHierarchy` over **one pure validator of loaded facts**,
  so the pre-check and the locked re-check cannot drift
- the create, update and move writers — call sites
- `task-types.ts` — H3/H6 in delete
- `api/src/services/tasks.ts` — `epics` in `listBoardTasksForUser` through
  `listEpicSummaries` with the `canUserReadRunDerivedRecord` callback; detail
  `parent` / `progress`
- `project-task-search.ts` and `api/src/routes/tasks.ts` — filters, optional
  `query`
- `worker/src/control/ticket-trigger-dispatch.ts`,
  `ticket-trigger-decision.ts` — the epic fact and skip
- `worker/src/control/ticket-work.ts` — the start's re-check under the work
  lock
- the board read, detail and search projections — `parentTaskId` null when
  the epic is unreadable
- `packages/team-admin/src/ticket-work-pickup.ts` — no assignment for an epic
- tests (below)

*Agent U — admin:*

- `kanban/board-view.ts`
- `pages/project/ProjectBoardTab.tsx`, `ProjectView.tsx` — List in Configure
- `kanban/BoardListView.tsx`, `board-list-tree.ts`, `useCollapsedEpics.ts` (new)
- `kanban/ticket-meta.tsx` (extracted from `KanbanCard.tsx` first, no visual
  change)
- `kanban/TaskEpicField.tsx`, `TaskEpicChildrenSection.tsx` (new)
- `TaskDialog.tsx` / `TaskDialogMeta.tsx` — placement
- `KanbanCard.tsx` — epic chip and progress
- `facades/tasks/hooks.ts` — search filters, children paging
- `styles.css` — `.board-list*` geometry, the indent and guide tokens
- translations ×7
- `admin/test/board-list-tree.test.ts`
- `admin/e2e/board-list/*` (new suite), `admin/e2e/task-dialog/*` —
  scenarios `epic`, `child`
- `admin/vite.config.ts` and `turbo.json` — `NESSIE_BOARD_LIST_E2E_FIXTURE`
- `admin/package.json` — `test:e2e:board-list`

*Agent T — tools:*

- `builtin-ticket-tools.ts` — `parentTicketId`, `ticket_search` filters
- `ticket-hierarchy-lines.ts` — the Epic line, the children lines
- `ticket-search.ts`
- `api/src/mcp/tools/boards.ts` — `parentTaskId`; `epics`; `parent` and
  `progress` on `nessie_task_get`
- tests

**Wave B2 (orchestrator):** the §7.5 documents for epics, the real-stack
`admin/e2e/project-usability/epics.mjs`, the browser verification, and the PR.

### 7.4 Gates and verification

Every wave's gate runs on the integration branch after merge, with
`DATABASE_URL` exported and `--no-daemon`, because implementers run
concurrently and the Turbo daemon crosses worktrees:

```
pnpm exec turbo run build --no-daemon --filter=@nessie/schemas --filter=@nessie/team-admin
pnpm --filter @nessie/api exec prisma generate
pnpm exec turbo run typecheck --no-daemon
DATABASE_URL=… pnpm exec turbo run test --no-daemon --filter=@nessie/api --filter=@nessie/team-admin --filter=@nessie/worker --filter=@nessie/admin
pnpm --filter @nessie/worker build
pnpm lint          # includes lint:translations, lint:migrations, markdown structure, max-lines
```

The migration is also run on a throwaway pgvector container, once from empty
and once on the upgrade baseline.

**Tests that must exist — PR A:**

- **Type CRUD.** `TYPE_NAME_TAKEN` by normalised name. A rename clears
  `systemNameKey`. Reordering works. A `role` key is refused by the update
  schema.
- **Seeding.** The three board creators seed. `copyColumnsFromBoardId` copies
  types. An archived board refuses a type write (`BOARD_ARCHIVED`).
- **Delete with replacement.** Tickets are re-pointed, one audit row is
  written, and no `type_changed` rows.
- **Validation.** `TYPE_NOT_ON_BOARD` for another board's type and for a
  projectless ticket.
- **Move.** A type follows by name and role, is created when missing, and
  takes the suffixed name on a role clash. A null-`boardId` ticket moving
  within its default board keeps its type and writes no `type_rehomed`.
- **Removal.** `removeBoard` `move` re-homes types by the same equivalence.
- **Sync.** A stand-in adapter's `applyInboundItem` leaves `typeId` untouched.
- **Tool parity.** The PA and MCP round-trip `typeId`, and each refusal comes
  back as its sentence.

**Tests that must exist — PR B:**

- **Rules.** H1–H8, each refused with its code. A single patch that makes a
  ticket an epic and clears its parent passes. Making a sprint's ticket an
  epic clears its iteration, and `ticket_iteration_set` on an epic is refused.
- **Two real connections.** "Set the parent to E" racing "make E a Bug": one
  wins, and the other gets `PARENT_NOT_EPIC` or `EPIC_HAS_CHILDREN`. The same
  for "attach to E" racing "move E to another board".
- **Lock order.** A hierarchy save racing an ordinary save of the same ticket
  (title and priority) both commit, one after the other, with no `40P01`.
  This pins the row-then-project order (§3.3).
- **Move.** A child moved to another board is detached, with `parent_changed
  { reason: 'moved_board' }`. An epic holding tickets is refused. A
  null-`boardId` move within the default board keeps the parent.
- **Default board changes.** After `updateBoard` promotes another default:
  - a tree on the old default is intact, with epic and tickets materialised
    to the same board, so H4 holds;
  - a move between two of the old board's columns still keeps type and
    parent.
- **Removal's *move*.** It keeps every tree and clears a `parentTaskId` that
  points outside the moved pool. A seeded stale link stands in for an April
  one.
- **Delete.** `deleteBoardTaskType` refuses a replacement that would break H3
  or H6.
- **`epics` on the board read:**
  - context summaries for an out-of-sprint epic and for a parent past the cap;
  - `progress` leaves out `cancelled` and counts an archived `done`;
  - a child the viewer may not read is neither counted nor listed.
- **Detail.** `parent` is null when the viewer may not read the epic, and so
  is `parentTaskId` — on the board read, the detail and search alike.
- **Search.** `isEpic`, `parentTaskId`, `typeId=none`; a filter-only query;
  text with filters. A semantic request with a filter is refused
  `SEARCH_FILTERS_FULLTEXT_ONLY`. The global search box's own request is
  unchanged.
- **Ticket work:**
  - `decidePickup` skips an epic with `epic_ticket`, after the origin rule;
  - dispatch writes the skip delivery;
  - `resolvePickupAssignment` returns none for an epic on move, create and
    transition;
  - `startTicketWork` skips a ticket that became an epic after its pickup was
    decided.
- **Migration.** April links are cleared (the archived-board row is kept), and
  the CHECK and the index exist.
- **Tree builder.** Order, context rows, filter expansion, archived last and
  collapse. `useCollapsedEpics` survives a throwing `localStorage`.

**Browser** — headless, on this worktree's ports, screenshots read before the
PR:

- **`test:e2e:task-dialog`** gains four scenarios:
  - `types`: create, rename, reorder, and delete with replacement, including
    the epic-only replacement;
  - `type-field`: the hints, *Manage types…*;
  - `epic`: the children section, *Show more*, *Add existing…*, *Remove from
    epic*;
  - `child`: the Epic field, *Open epic*, Back.
- **New `test:e2e:board-list`** is a pure fixture suite
  (`NESSIE_BOARD_LIST_E2E_FIXTURE`) over the real `ProjectBoardTab` →
  `BoardListView`, at 1280 and 390 px:
  - the tree, collapse, and the collapse still there after a reload;
  - *Collapse all*;
  - a filter expanding its groups, with context rows;
  - archived rows;
  - a scrum sprint's context epic;
  - the add-under-an-epic doorway;
  - 44 px targets on the phone;
  - Tab order: chevron → row → `+`.
- **`test:e2e:agent-triggers`** `board` scenario: marks, the epic chip,
  progress, and the `epic_ticket` sentence on an epic's work chip.
- **Real stack, `project-usability/epics.mjs`:**
  - create an epic and two tickets from its dialog;
  - the List view's tree;
  - collapse survives a reload;
  - the type filter narrows;
  - an API move of a child to another board detaches it and carries its type
    by name;
  - removal's *move* keeps the tree.
- **`CLAUDE.md`** gains the `test:e2e:board-list` bullet and the new
  task-dialog scenarios, as every suite has one.

### 7.5 Documentation that changes with the code

- **New `docs/standards/ticket-types-and-epics.md`.** The rule file:
  board-owned types, role immutability, H1–H8 and the lock, move and removal,
  the epic skip, and the doorways. A lands the type half and B the epic half.
- **`AGENTS.md` → Architecture.** One routing sentence beside "A board owns its
  tickets": *a type is its board's, an epic is a ticket whose type holds
  tickets on the same board, and one writer keeps the tree true*, with the link.
- **`ticket-activity.md`.** The three history events, and rows in the "three
  agent surfaces" table (`typeId` / `parentTaskId`, `nessie_task_type_*`).
- **`ticket-work.md`.** `epic_ticket` in "Only a board editor's own move
  starts work" and in the vocabularies.
- **`board-lifecycle.md`.** Types move with the pool; archive freezes them.
- **The sharing plan's delivery chapter.** The §6.7 projection note.
- **The boards plan's `as-built.md`.** One line: Jira's issue type stays a
  custom field until Phase C.
- **`CLAUDE.md`.** The suite bullets.
- **This plan.** Its status line, and a §9 *As built* when B lands.

### 7.6 Risks, and the default each proceeds on

- **April links in production.** A sanity check Ondrej can run before B
  merges (agents may not read production data):

  ```sql
  SELECT count(*) FILTER (WHERE t.parent_task_id IS NOT NULL) AS linked,
         count(*) FILTER (WHERE t.parent_task_id IS NOT NULL
                          AND b.archived_at IS NOT NULL)    AS linked_on_archived_boards
  FROM tasks t LEFT JOIN boards b ON b.id = t.board_id;
  ```

  The expected `linked_on_archived_boards` is 0, since a spawn-era task was
  projectless. A non-zero answer changes nothing: those links are inert on
  every read and are cleared by the pool move that could revive them (§3.4
  step 4). No migration disables a trigger.
- **Every active board gains three types at deploy.** Proceed: that is what
  makes types reachable on day one. A board that wants none deletes them,
  choosing *No type* as the replacement.
- **Two "Type"s on a Jira board** until Phase C (§6.6). Proceed. The custom
  field names its source.
- **"Lines" beside "List".** Proceed with both, with distinct icons and help
  text. §2 question 1 asks whether Lines should be renamed.
- **`epics` cost.** One `findMany` for missing epics plus one children read.
  Both are bounded by the parents of at most 500 tickets. Measured on the
  largest local board before B's PR, and the numbers are put in it.
- **Files at the ceiling:** `TaskDialog.tsx`, `KanbanBoard.tsx`,
  `routes/tasks.ts`, `project-tasks.ts`, `pa-tools/tickets.ts`. New modules,
  and a `TaskDialogMeta.tsx` split, not growth.
