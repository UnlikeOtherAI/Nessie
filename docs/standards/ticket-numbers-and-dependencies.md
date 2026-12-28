# Ticket numbers and dependencies

The rules a later change must keep for project abbreviations, ticket keys
(`ERP-42`), tickets that wait for other tickets, and the pictures of teams a
project is shared with.

- [Abbreviations](#abbreviations)
- [Numbers and keys](#numbers-and-keys)
- [Finding a ticket by its key](#finding-a-ticket-by-its-key)
- [Dependencies](#dependencies)
- [Reads](#reads)
- [Where a person meets them](#where-a-person-meets-them)
- [Doors for programs and agents](#doors-for-programs-and-agents)
- [Shared projects](#shared-projects)

## Abbreviations

- **Format:** 2 to 10 characters, A to Z and 0 to 9, starting with a letter
  (`ProjectAbbreviationSchema`). Input is trimmed and upper-cased first.
- **Unique in the team among live projects.** The partial unique index
  `projects_team_abbreviation_key` holds it. A deleted project and the hidden
  project behind a team's channels (`channel_root`) hold no abbreviation, so
  theirs can be used again.
- **The database gives one when nobody chose it.** `assign_project_abbreviation`
  takes the initials of the first four words, or the first three letters of a
  single word, and adds the first free number (`ERP`, `ERP2`). A name with no
  Latin letters gets `PRJ`. It is a trigger because several places create
  projects and the previous release's replicas keep writing during a rollout.
  The migration's backfill uses the same functions, oldest project first.
- **A chosen one is never changed for the person.** One in use is refused with
  `PROJECT_ABBREVIATION_TAKEN` (409), a malformed one with
  `PROJECT_ABBREVIATION_INVALID` (400). Only a project that changes team or
  comes back from deletion gets a number added when its own is taken.
- Whoever may change the project (`canModifyProject`) may change it, in project
  settings on web, iOS and Android, by `PATCH /api/v1/tasks/projects/:id` and by
  `nessie_project_update`. Creation takes it too, optionally.

## Numbers and keys

- **`Task.number` counts from 1 in each project.** The trigger
  `tasks_ticket_number` takes the next one from `project_ticket_counters` under
  that row's lock, so two tickets made at once never share a number. The counter
  only goes up: a deleted ticket's number is not used again. A creation that
  rolls back returns its number.
- **No writer sets a number.** One sent on insert or update is replaced by the
  trigger's.
- **A ticket that moves to another project gets that project's next number.** Its
  id, links and history stay the same. The old key finds nothing afterwards.
- **A ticket in no project has no number and no key.**
- **The key is stored nowhere.** `ticketKey(abbreviation, number)` puts it
  together at each read, so a new abbreviation renames every key at once. Never
  write a key into history, a link or an id. Links use the ticket id.
- A mirrored ticket has both its Nessie key and its source's own key
  (`externalKey`). Show both where the source is shown; do not swap them.
- Lock order for every ticket write: ticket rows, project row, counter.
  `tasks_ticket_number` sorts after `tasks_protect_archived_board` by name for
  that reason.

## Finding a ticket by its key

`parseTicketReference` reads a whole search text of the form `42`, `#42` or
`ERP-42`, in any case. It is a structural check on an identifier, not a guess at
what a person meant, and a key inside a longer text is not one.

The one ticket search (`searchProjectTasks`) adds tickets with that number, in
the named project if the text has an abbreviation, to the tickets the words
match, and puts them first. It runs inside the caller's own visibility, so a
number never confirms that a ticket exists.

## Dependencies

`task_dependencies` holds one row for each "`task_id` waits for
`depends_on_task_id`". It is separate from the epic a ticket is in
(`parentTaskId`) and from a workflow's dependencies.

- **A dependency starts and stops nothing.** A ticket with unfinished
  dependencies can be moved, assigned and closed. It does not wake an agent
  either: `dependencies_changed` is not a ticket trigger event.
- **Any project of the team.** Both ends must be readable by the person who adds
  the dependency, and only the waiting ticket has to be writable. Nothing crosses
  teams.
- **One writer:** `changeTaskDependencies` in
  `packages/team-admin/src/task-dependencies.ts`. A new ticket's
  `dependsOnTaskIds` go through `linkNewTaskDependencies` in the transaction
  that creates it.
- **Whole or not at all.** One refused ticket in a batch adds none. Adding a
  dependency that is there, or removing one that is not, changes nothing and
  writes no history.
- **No circles.** The writer takes the organisation's advisory lock
  `task-dependencies:<organizationId>`, locks the named tickets in id order,
  reads everything the new prerequisites already wait for, and refuses if the
  waiting ticket is among it. Two people adding the two halves of a circle at
  the same moment are checked one after the other. The database refuses a ticket
  waiting for itself by itself.
- **At most 50 for each ticket** (`TASK_DEPENDENCY_LIMIT`).
- **An archived project or board is read-only**, its tickets' dependencies
  included (`task_dependencies_archive_read_only`).

| Refusal | Status | When |
| --- | --- | --- |
| `DEPENDENCY_NOT_FOUND` | 404 | No such ticket this person can read in the team |
| `DEPENDENCY_SELF` | 400 | The ticket would wait for itself |
| `DEPENDENCY_LIMIT` | 400 | More than 50 |
| `DEPENDENCY_CYCLE` | 409 | The other ticket already waits for this one, directly or through others |

A refusal carries `dependsOnTaskId`. A circle also carries `path`, the tickets it
runs through with their keys and titles, but only when the person may read every
one of them. Otherwise the refusal says there is a circle and no more.

A change writes `dependencies_changed` in the ticket's history with the ids added
and removed. The history line names no ticket, because its reader may not be able
to read the other one.

## Reads

- `readTaskDependencies` returns `dependencies` (what the ticket waits for) and
  `blocking` (what waits for it). Each entry has the id, key, title, ticket type,
  status, project and column.
- The dependency picker adds `includeColumn=true` to `GET /api/v1/tasks/search`.
  This display option alone cannot start a search. After visibility checks and
  paging, `withTaskBoardColumns` resolves the same home column and pin as a saved
  link in one batch. Translate `columnSystemNameKey` for seeded columns and show
  `columnName` for custom ones. Archived or unplaced tickets and older responses
  fall back to status. A reason the ticket cannot be picked takes precedence.
- **A ticket the reader may not read is left out, with no count.** Each end is
  asked for on its own: ticket visibility in the query, then the rule for tickets
  a run derived in a room.
- A board card has `openDependencyCount`: how many readable tickets it waits for
  that are neither done nor cancelled.
- A change publishes `task.activity` with `changes: ['dependencies']` and no
  content. Open tickets and boards read again.

## Where a person meets them

- **Ticket:** a Dependencies section with what it waits for and what waits for
  it. **Add dependency** opens an autocomplete on the web and a sheet on iOS and
  Android. Every row and every result shows the ticket type's icon (a plain
  ticket icon for "No type"), the title, and the key with its column, type and
  epic. A refusal stays beside the search with its reason, and the search stays
  open with the query and matching tickets intact. On the web, wait for the
  write before accepting another selection. Return focus to the search on
  refusal and to **Add dependency** on success.
- **Board card:** the key, and how many tickets it still waits for.
- **Project settings:** Abbreviation.
- **Search, backlog, epics and dependency rows** show the key.

The Android screens are Compose. The React Native Android app has no ticket
screens.

## Doors for programs and agents

| Door | Read | Change |
| --- | --- | --- |
| REST | `GET /api/v1/tasks/:taskId/dependencies` | `POST` the same path with `{ dependsOnTaskIds }`; `DELETE …/dependencies/:dependsOnTaskId` |
| Paired MCP | `nessie_task_dependency_list`, and `dependencies` and `blocking` on `nessie_task_get` | `nessie_task_dependency_update` (`addTaskIds` / `removeTaskIds`, one or many); `dependsOnTaskIds` on `nessie_task_create` |
| Agent builtins | `ticket_read` | `ticket_dependencies_update`; lent with ticket write access |
| Page tools | `ticket_dependencies_inspect` | `ticket_dependency_add` (by key), `ticket_dependency_remove` |

Every REST answer is the ticket's whole list after the change. MCP needs
`boards_read` to list and `boards_write` to change. A shared agent sees and links
tickets of its channel's project; the Personal Assistant, those its person can
read. A `ticket.work` run and a sponsored research run read dependencies and cannot
change them. A run on private ticket work sees its one ticket and no dependencies.

`nessie_project_list` (with optional `projectId` or `query`), `nessie_project_create` and
`nessie_project_update` carry `abbreviation`. Ticket answers carry `number` and
`key`, and `nessie_task_search` finds by either.

## Shared projects

A project whose board is shared with another team shows that team's small picture
beside its name in the Projects menu, the directory and the project's header. A
board received from another team shows the picture of the team it came from.

- `sharedTeams` on a project holds `externalTeamId` and `avatarImageUrl` for each
  team with an active, healthy, accepted share of a board that is not archived.
  `sourceTeam` on a received board is the same shape.
- **A team is an id and a public picture, never a name.** The web names it only
  when the reader is in that team too; iOS and Android say "another team" or
  "N other teams".
- **A guest gets an empty list.** They are in the project only and are told
  nothing about its other teams.
- It is one query for a page of projects the reader has already been admitted to
  (`api/src/services/project-shared-teams.ts`). It grants nothing.
