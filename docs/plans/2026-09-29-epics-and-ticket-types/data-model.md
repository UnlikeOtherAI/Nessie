# Data model

Part of [epics and ticket types](overview.md).

## 3. Data model

### 3.1 `TaskType` — a board's own vocabulary

A type belongs to one board, exactly as a `TaskLabel` does
([ticket activity](../../standards/ticket-activity.md) → "Labels"): unique on
that board by normalised name, pinned to the board's project by a composite
foreign key, cascaded with its board. The same name on two boards is two types.

```prisma
enum TaskTypeRole {
  standard
  epic
}

/// A built-in type's stable identity, so an unrenamed seed row is translated
/// for each viewer rather than stored in one language — the
/// `Board.systemNameKey` / `BoardColumn.systemNameKey` precedent.
enum TaskTypeSystemKey {
  bug
  feature
  epic
}

/// What a ticket is on its board: Bug, Feature, Epic, or whatever the board
/// calls its own. `role` is the only part the platform acts on — an `epic`
/// ticket may hold other tickets — and it is fixed at creation. Name, colour
/// and icon are the board's own words and change freely.
model TaskType {
  id              String             @id @default(uuid()) @db.Uuid
  organizationId  String             @map("organization_id") @db.Uuid
  /// Denormalised from the board and pinned to it by the composite FK below.
  projectId       String             @map("project_id") @db.Uuid
  boardId         String             @map("board_id") @db.Uuid
  name            String
  /// lower(trim(name)) through normalizeLabelName; the uniqueness key on a board.
  normalizedName  String             @map("normalized_name")
  /// Set on a seeded type until a person renames it; cleared by any rename.
  systemNameKey   TaskTypeSystemKey? @map("system_name_key")
  /// Immutable after create (the TaskFieldDefinition.type precedent).
  role            TaskTypeRole       @default(standard)
  /// `#rrggbb`, lower-case — data, not a theme token (the label carve-out).
  color           String             @default("#6b7280")
  /// One of TASK_TYPE_ICONS (@nessie/schemas); checked by the one writer.
  icon            String
  position        Int
  createdByUserId String?            @map("created_by_user_id") @db.Uuid
  createdAt       DateTime           @default(now()) @map("created_at")
  updatedAt       DateTime           @updatedAt @map("updated_at")

  organization Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)
  project      Project      @relation(fields: [projectId], references: [id], onDelete: Cascade)
  // COMPOSITE on (boardId, projectId), the TaskLabel shape: a type's project is
  // its board's project by construction. The cascade is a backstop —
  // removeBoard re-homes types onto the chosen board before the row goes.
  board        Board        @relation(fields: [boardId, projectId], references: [id, projectId], onDelete: Cascade)
  tasks        Task[]

  @@unique([boardId, normalizedName])
  @@index([boardId, position])
  @@index([projectId])
  @@map("task_types")
}
```

`Board` gains `taskTypes TaskType[]`; `Project` and `Organization` gain the back
relations Prisma requires.

**No source ownership in v1.** `TaskLabel` carries `sourceId`/`externalId`
because sync writes labels. Nothing syncs a type until the phase in
[agents and integrations](agents-and-integrations.md) §6.6, which adds the same
two columns in its own migration when it needs them.

**No default type.** An untyped ticket (`typeId` null) is an ordinary ticket and
reads as *No type*. See §1 "Untyped tickets" in the [overview](overview.md) for
why, and §2 question 2 for the alternative.

### 3.2 `Task` — two columns, one already there

```prisma
model Task {
  // … unchanged …
  parentTaskId String?   @map("parent_task_id") @db.Uuid   // exists since 2026-04-08
  typeId       String?   @map("type_id") @db.Uuid          // new
  type         TaskType? @relation(fields: [typeId], references: [id], onDelete: SetNull)

  @@index([parentTaskId])   // new: children reads and the SetNull cascade scan without it
  @@index([typeId])         // new: type filter, taskCount, delete-with-replacement
}
```

- `parentTaskId` and its `TaskHierarchy` self-relation (`onDelete: SetNull`)
  stay exactly as they are. Only the index and a CHECK are added.
- `typeId`'s `SetNull` is a backstop. `deleteTaskType` re-points tickets to the
  chosen replacement in its own transaction before the row goes (§4.2).
- A projectless task (an agent run's own task) has no home board. It can carry
  neither a type nor a parent (rule H7 below).
- **"A ticket's type is its home board's" is the writer's rule, not a foreign
  key.** A composite `(type_id, board_id) → task_types (id, board_id)` would
  have two gaps:
  - it would skip every default-board ticket, whose `board_id` is null
    (`MATCH SIMPLE`);
  - it would have to be `DEFERRABLE`, since a move and a board removal change
    `board_id` before they re-home the type.

  `TaskLabelLink` made the same call. The re-home functions (§4.1) and the
  `TYPE_NOT_ON_BOARD` check keep it, and a DB-backed test pins every move path.

### 3.3 The hierarchy — eight rules, one writer

These are invariants of the data. The storage layer can enforce only the first
(the CHECK); `@nessie/team-admin` `task-hierarchy.ts` enforces the rest, and it
is the only code that writes `parentTaskId` or `typeId` (§4.1).

| # | Rule | Refusal |
|---|---|---|
| H1 | A ticket is never its own parent. | CHECK `tasks_parent_not_self` |
| H2 | A parent is a ticket whose type has role `epic`. | `PARENT_NOT_EPIC` |
| H3 | An epic has no parent — one level, epic → tickets. | `EPIC_CANNOT_HAVE_PARENT` |
| H4 | A parent and its children share a home board (`resolveTaskHomeBoard`). | `PARENT_OTHER_BOARD` |
| H5 | A new parent is open: not archived, not `failed`/`cancelled`. A child already under an epic that later closes stays under it. | `PARENT_CLOSED` |
| H6 | A ticket with children keeps an `epic`-role type. | `EPIC_HAS_CHILDREN` (with the count) |
| H7 | Type and parent need a home board: a projectless task carries neither, and a type is its home board's. | `TYPE_NOT_ON_BOARD`, `PARENT_NOT_FOUND` |
| H8 | An epic is in no iteration. A sprint's points and burndown count work, and an epic's own points would count its tickets twice. | `EPIC_NOT_IN_ITERATION` when an iteration is set on an epic or an epic is created into one. Making a ticket an epic **clears** its iteration in the same write rather than refusing: the dialog has no sprint field to fix a refusal with. |

H2 and H3 together make depth exactly one: only an epic holds tickets, and an
epic is never held. H4 is what keeps "one board's work never appears on
another" (`boardTaskPoolWhere`) true of the tree: a board's tree is drawn
entirely from that board's own tickets.

**Concurrency.** Every task `UPDATE` already takes two locks, in this order:

1. the ticket's own row, which the `UPDATE` locks before its `BEFORE` trigger
   fires;
2. `SELECT … FROM projects WHERE id = $1 FOR UPDATE`, taken inside the
   `tasks_protect_archived_board` trigger (`20260927120000_board_lifecycle`).

`lockTicketForWork` also starts from the ticket row (`FOR NO KEY UPDATE`).

A write that changes a type or a parent takes the **same two locks in the same
order, before it reads what it validates**, and then validates under them
(§4.1):

- it locks the ticket rows it will write, in id order
  (`SELECT … FROM tasks … ORDER BY id FOR UPDATE`);
- then it locks the project row.

Every other task write in the project needs that project row, so under it
nothing can change a parent's role or board, or give an epic a new ticket. The
check and the write see one state.

The order matters. Taking the project row *first* would put an ordinary edit
dialog on the order that inbound sync (`board-source-apply.ts:186`) and
`removeBoard` use, and would add a deadlock whenever two people save the same
ticket at once. There is no new lock class, and no race window between "the
parent is an epic" and "the child now points at it".

### 3.4 Migrations — `<ts>_task_types/` and `<ts>_task_epics/`

The steps below are one list so their order is visible. They ship as two
migrations, one per pull request (§7.1):

- **`task_types` (PR A):** steps 1, 2, the `type_id` half of 3, 6 and 7.
- **`task_epics` (PR B):** the `parent_task_id` half of 3, then 4 and 5.

Both are additive only. Neither has `DROP COLUMN`, `DROP TABLE` or
`SET NOT NULL`, so both stay off `deploy-incompatible-migrations.json` and the
previous build keeps running beside them. The old code never writes `type_id`,
and nothing has written `parent_task_id` since 2026-04-14. In order:

1. `CREATE TYPE task_type_role AS ENUM ('standard','epic')`;
   `CREATE TYPE task_type_system_key AS ENUM ('bug','feature','epic')`.
2. `CREATE TABLE task_types (…)` per §3.1. Add the composite FK
   `(board_id, project_id) → boards(id, project_id) ON DELETE CASCADE`, the
   organisation and project FKs, `UNIQUE (board_id, normalized_name)`, and
   indexes on `(board_id, position)` and `(project_id)`.
3. `ALTER TABLE tasks ADD COLUMN type_id uuid REFERENCES task_types(id) ON DELETE SET NULL`;
   `CREATE INDEX tasks_type_id_idx ON tasks (type_id)`;
   `CREATE INDEX tasks_parent_task_id_idx ON tasks (parent_task_id)`.
   `tasks` is not on the `lint-migrations` CONCURRENTLY list, so plain
   `CREATE INDEX` matches every other `tasks` index.
4. **Clear the April links.** The phase-1 spawn runtime (`524470d75`,
   2026-04-08) wrote `parent_task_id` for agent-spawned sub-tasks, and
   `a36ad0912` (2026-04-14) removed that writer. No epic exists yet, so any
   remaining link breaks H2:
   `UPDATE tasks SET parent_task_id = NULL WHERE parent_task_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM boards b WHERE b.id = tasks.board_id AND b.archived_at IS NOT NULL)`.
   The archived-board trigger would refuse a row on an archived board, so the
   statement excludes those rows rather than disable the trigger. A projectless
   row passes, because the trigger locks and checks nothing when `project_id` is
   null.

   A link left on an archived board is inert, and needs no bypass:
   - every read projects a `parentTaskId` only when it names a readable
     epic-role ticket of the child's own board (§4.4), so it is never shown;
   - `removeBoard`'s *move* clears any `parentTaskId` that points outside the
     pool it moves (§4.2), so it is dropped the moment an archived board's
     tickets could be edited again. For every tree H4 keeps, that is a no-op.

   §7.6 has a count Ondrej can run against production as a sanity check
   (agents may not read production data). The expected answer is zero, since
   a spawn-era task was projectless, and either answer needs no change here.
5. `ALTER TABLE tasks ADD CONSTRAINT tasks_parent_not_self CHECK (parent_task_id IS NULL OR parent_task_id <> id)`.
6. **Seed every active board** with the three built-in types, in one
   `INSERT … SELECT` over `boards WHERE archived_at IS NULL`:

   | position | name | system key | role | colour | icon |
   |---|---|---|---|---|---|
   | 0 | Bug | `bug` | standard | `#ef4444` | `bug` |
   | 1 | Feature | `feature` | standard | `#22c55e` | `feature` |
   | 2 | Epic | `epic` | epic | `#8b5cf6` | `epic` |

   The colours are `LABEL_PALETTE` entries, and `created_by_user_id` is null (a
   seed has no author). `id` is `gen_random_uuid()`. Both `created_at` and
   `updated_at` are `now()`: Prisma's `@updatedAt` has no database default, so
   a raw `INSERT` that leaves `updated_at` out fails `NOT NULL`. Archived boards are frozen snapshots whose tickets are
   all untyped, so they get nothing. A later move of their tickets carries no
   type, so nothing is lost.
7. `CREATE TRIGGER task_types_protect_archive BEFORE INSERT OR UPDATE OR DELETE ON task_types FOR EACH ROW EXECUTE FUNCTION protect_archived_board_structure();`
   The function already reads `board_id`, which is why `board_columns`,
   `task_labels` and `board_watchers` share it. `tasks.type_id` and
   `tasks.parent_task_id` need nothing new, because `tasks_protect_archived_board`
   already freezes every column of an archived board's ticket.

Test the migration on a throwaway pgvector container: once from empty, and once
on the upgrade baseline (`api/prisma/upgrade-fixtures/`, the CI `upgrade-path`
job's flow).

### 3.5 Wire shapes — `@nessie/schemas`

New `packages/schemas/src/task-types.ts`:

- `TaskTypeRoleSchema = z.enum(['standard','epic'])`.
- `TaskTypeSystemKeySchema`.
- `TASK_TYPE_ICONS`: a closed tuple of twelve *semantic* marks — `bug`,
  `feature`, `epic`, `task`, `story`, `chore`, `improvement`, `question`,
  `risk`, `research`, `design`, `release` — and `TaskTypeIconSchema =
  z.enum(TASK_TYPE_ICONS)`. They are meanings, not drawings. The admin maps
  each one to an icon-library name in one exhaustive
  `Record<TaskTypeIcon, IconName>` (§5.1). The schema package cannot import
  the registry, and a meaning survives a change of drawing.
- `TaskTypeNameSchema`: `NonEmptyStringSchema.max(40)`.
- `TaskTypeSummarySchema = { id, name, systemNameKey, role, color, icon }`.
  This is what a ticket record carries. The colour reuses `LabelColorSchema`.
- `TaskTypeRecordSchema = TaskTypeSummary & { position, taskCount }`. This is
  the settings read.
- `CreateTaskTypeBodySchema = { name, role, color?, icon }`, strict.
- `UpdateTaskTypeBodySchema = { name?, color?, icon?, position? }`, strict. It
  has **no `role` key**, so the parser refuses a role change as an unknown key,
  exactly as `UpdateTaskFieldBodySchema` has no `type`.
- `DeleteTaskTypeBodySchema = { replacementTypeId: uuid | null }`. The choice
  is required, never defaulted.
- `TASK_TYPE_ERROR_CODES`: `TYPE_NAME_TAKEN`, `TYPE_NOT_FOUND`,
  `TYPE_NOT_ON_BOARD`, `TYPE_REPLACEMENT_INVALID`, and the hierarchy codes in
  §3.3 plus `PARENT_NOT_FOUND`.

`packages/schemas/src/task-records.ts`:

- `TaskRecordSchema` gains `type: TaskTypeSummarySchema.nullable()`.
  `parentTaskId` is already there.
- `EpicProgressSchema = { total, done }`: `total` counts the children the
  viewer may read, excluding `cancelled`; `done` counts those with status
  `done`. An archived done child still counts as done, because *Archive done*
  must not make an epic look less finished.
- `EpicSummarySchema = { id, title, type, status, archivedAt, columnId, progress }`.
- `BoardTasksResponseSchema` gains `epics: EpicSummarySchema.array()`: every
  epic that is in `tasks` or is the parent of one (§4.4).
- **Mixed versions parse.** `type` is `.nullable().default(null)` and `epics`
  is `.default([])`. Two readers can meet data without them, and both then see
  untyped tickets and no epics instead of failing the parse:
  - an admin reading an older API replica mid-deploy;
  - a board read the read cache persisted from the previous build
    (`admin/src/providers/read-cache-policy.ts:94`), which it re-parses on
    restore (`read-query-cache.ts:109`).
- `TaskDetailRecordSchema` gains `parent: EpicSummarySchema.nullable()`, and
  `progress: EpicProgressSchema.nullable()` for an epic.

`api/src/contracts/tasks-board.ts`:

- `CreateTaskBodySchema` gains `typeId?: uuid` and `parentTaskId?: uuid`.
- `UpdateTaskBodySchema` gains `typeId?: uuid | null` and
  `parentTaskId?: uuid | null`. Absent leaves the value alone; `null` clears it.

`packages/schemas/src/task-events.ts` gains three history payloads, each built
on `authoredEventShape` with `requireAuthorMatchingOrigin`, and each refusing
an event that changes nothing:

- `type_changed { from: uuid|null, to: uuid|null }`
- `parent_changed { from: uuid|null, to: uuid|null, reason?: 'moved_board' }`
- `type_rehomed { fromBoardId, toBoardId, from: uuid, to: uuid }`

None joins `TICKET_TRIGGER_EVENT_TYPES` (§6.4).

`SearchTasksQuerySchema` (`api/src/contracts/tasks-board.ts:94`) is the human
search's query. It gains `boardId`, `typeId` (uuid or `'none'`), `isEpic`
(boolean), `parentTaskId` (uuid or `'none'`) and `includeArchived`. `query`
becomes optional — still `min(2)` when present — and a request that names
neither a query nor a filter is refused. The filters are `fulltext`-only, so a
`semantic` request naming one is refused (§4.4).
