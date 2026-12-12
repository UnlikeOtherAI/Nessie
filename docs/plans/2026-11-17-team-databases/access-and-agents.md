# Team databases: access, routes and agent tools

Part of [the plan](overview.md).

## Who may do what

One function decides, for a person, an agent run and a paired program:
`tableAccess(viewer, table)` in `@nessie/team-data`, composed from the
predicates that already decide projects. It adds no grant, no role and no
sharing list.

| Table | May read, edit rows and change columns |
| --- | --- |
| The whole team's (`projectId` empty) | Every member of the team |
| Limited to a project | Whoever reads that project's content in full: `projectContentReadLevel(...) === 'full'`, so everyone in the team for a public project, its members and organisation owners and admins for a protected one |

- The selected team is checked first and is the only team a request can
  reach: it selects the database. A table id from another team is not found,
  because it is not in this database.
- A table the viewer may not read is absent from every list and answers
  `not_available` by id, exactly as a missing one does.
- Reading and writing are one permission, the equal-rights rule
  [boards](../../standards/team-model.md#who-may-change-a-project-or-a-channel)
  follow. Undo and history are the safety net (see
  [storage](storage.md#inside-a-team-database)).
- **Changing who can see a table.** Narrowing the team's table to a project,
  or moving it between projects the person is in, is an ordinary edit.
  Widening a project's table to the whole team shows more people its rows,
  so only a person does it, in Table settings, and only one who may modify
  that project (`canModifyProject`). No agent tool takes that change.
- **Emptying the bin early** is a person's, for the same reason: it is the
  one act with no undo.

### An agent's run

| Run | Reads and writes |
| --- | --- |
| A person is live in it | What that person may, in the run's team |
| Nobody is live (a schedule, a trigger, ticket work, one agent asking another) | The team's tables, and a project's tables when the run's room is in that project |

The tools are held under the agent's tool policy for the new `tables`
category, like `spreadsheets`. They are never held by a customer's wake
(`clientsReplyRunHolds`) or an untrusted event's wake, the same exclusions
the document tools have.

### Disclosure

A table has a simple, explicit audience, and that is what a read stamps:

- A read of the team's table adds `team:<teamId>` to the run's
  `ConsumedSourceSink`, the way `clients_outbox_read` stamps the team.
- A read of a project's table adds `project:<projectId>`.
- `table_list`, `table_describe`, `table_query`, `table_export`, and any
  write result that returns row contents are reads. The stamp is added in the
  same change as the tool.

So a run that read the team's venue list may prepare messages into the
team-wide Outbox: `teamAudienceBeyondTeamReadable` (the name on `main` since
PR 1784; `teamAudienceBeyondProjects` before it, same file and call shape)
already treats the team, a public project of it, an ordinary public channel
and a team-readable agent as the team's to read
([source admission](../../standards/clients-outbox.md#agent-tools)). A
protected project's table still blocks, which is correct: not everyone in
the team may read it.

**A write is a publication to the table's audience**, so it is gated on what
the run has read, not on the reply:

- Everything in the sink must be the table's audience's to read. For the
  team's table that is `teamAudienceBeyondTeamReadable` with nothing
  blocking; for a project's table, the same test with that project also
  implied.
- A refusal uses `teamAudienceRefusal`'s wording: which kind of source stops
  it, and that a person can add it themselves.
- A person who dictates rows to a shared agent must succeed. That is
  [requester authority](../../standards/disclosure-boundaries/requester-authority.md),
  as for the Outbox: the person whose live turn the run serves is in the
  table's audience and can read every source right now, whoever wrote it.

**A run working in a project's own room.** Its room is one of the things it
has read. For a write into that project's table:

- From a public room of the project, the write goes through. Everyone who
  reads the project reads that room, so nothing reaches anyone new.
- From a private room of the project, the write goes through only for a
  person asking who can read that room; with nobody asking it is refused with
  the plain reason, as it is for the Outbox. The room's members are fewer than
  the project's readers. A person in that room can add the rows themselves.
- A person alone with a shared agent is the requester-authority case above.

Checks the tool tranche must pin with tests: a run that read only team or
public material writes; a run that read a protected project's document is
refused for the team's table and allowed for that project's table; a person
alone with a shared agent dictating a row succeeds; an unattended run
carrying a private-conversation source is refused; a run in a public room
of a protected project writes that project's table; a run in a private
room of it is refused.

## API

`api/src/routes/tables/*.ts`, under `/api/tables`. Every route answers the
selected team (`tenant.teamId`) for a signed-in member and calls one
`@nessie/team-data` function; the route holds no logic of its own. Mutations
are a person's, from a permitted browser origin.

| Route | Does |
| --- | --- |
| `GET /api/tables` | `{ database: "none" \| "creating" \| "ready" \| "failed", failureCode?, tables, limits }`. Never creates a database |
| `POST /api/tables` | Create a table `{ name, description?, projectId?, columns? }`. Creates the database if there is none |
| `GET /api/tables/:tableId` | The table, its columns, its views, `access`, limits |
| `PATCH /api/tables/:tableId` | Rename, describe, change who can see it |
| `DELETE /api/tables/:tableId` | To the bin |
| `POST /api/tables/:tableId/restore` | From the bin |
| `POST /api/tables/:tableId/columns` | Add a column |
| `PATCH /api/tables/:tableId/columns/:columnId` | Rename, describe, options, type (with the preview and `emptyUnconvertible`) |
| `DELETE /api/tables/:tableId/columns/:columnId` | Remove |
| `POST /api/tables/:tableId/columns/:columnId/restore` | Restore |
| `POST /api/tables/:tableId/columns/order` | Reorder |
| `POST /api/tables/:tableId/query` | Run a query document whose `from` is this table |
| `POST /api/tables/:tableId/query-draft` | Draft a query from plain language |
| `POST /api/tables/:tableId/rows` | `writeRows`, any mode |
| `GET /api/tables/:tableId/views` · `POST` · `PATCH /:viewId` · `DELETE /:viewId` | Saved views |
| `GET /api/tables/:tableId/history` | The change log, newest first, by cursor |
| `POST /api/tables/:tableId/export` | `{ format: "csv" \| "xlsx", query? }` → a download |
| `POST /api/tables/imports/preview` | Read `{ attachmentId }` or `{ pageId, sheet? }`, with `firstRowIsHeadings?` (true when absent), and answer the proposal: columns, suggested types, samples, the row count, the sheets. Stores nothing and creates no database |
| `POST /api/tables/imports` | Start an import: the source again, the reviewed mapping, and a new table's name or the table to add to. Creates the database if there is none. Answers the import and its id |
| `GET /api/tables/imports/:importId` | Progress, and the skipped rows |
| `GET /api/tables/bin` | Deleted tables, and per table its removed columns and deleted-row count |
| `POST /api/tables/bin/empty` | A person empties it; asks twice in the interface |

Errors use the one refusal shape. `database_being_created` is 409 with
`Retry-After: 2`; `database_unavailable` is 503; `not_available` is 404;
a validation refusal is 400; a limit refusal is 422.

**Realtime.** After a write commits, the route or the tool publishes
`table.changed` `{ tableId, seq }` on the team scope. It carries no content;
an open grid refetches the rows it shows. It is a hint: the write is in the
team database and the notification in the main one, so a lost notification
costs a stale screen until the next focus, never data. The event kind ships
inert first, per the
[two-builds rule](../../standards/horizontal-scaling/overview.md).

## Agent tools

Nine builtins, defined in `packages/runtime/src/builtin-table-tools.ts`, each
`category: 'tables'`. `TOOL_CATEGORIES` gains, after `spreadsheets`:

```ts
{ id: 'tables', label: 'Tables',
  description: 'Keep the team\'s lists in tables with typed columns: filter, count, add and change rows.' }
```

`tables` is not in `EFFECTFUL_TOOL_CATEGORY_IDS`, for the reason
`spreadsheets` is not: the data is the team's own, a wrong write is visible
and undone, and these are high-frequency writes.

The descriptions below are the text to ship. A table is named by its `key`.

**`table_list`** (safe). Summary: "List the team's tables."

> List the tables in this team's database: each table's key, name,
> description, number of rows and columns, and who can see it. Start here.
> A team that has never made a table has none, and that is not an error.

Parameters: none.

**`table_describe`** (safe). Summary: "Describe one table: its columns, types and saved views."

> Describe one table without reading rows: every column's key, name, type,
> description and choices, the number of rows, the saved views and the
> limits. Call it before you query or write, so you use real column keys and
> the right value for each type.

Parameters: `table`.

**`table_query`** (safe). Summary: "Filter, sort, count and group a table's rows."

> Run one query on one table. Use mode "records" to read rows and mode
> "aggregate" to count, add up, average, or find the least or most, grouped
> by one or more columns. Filter with "where" instead of reading everything:
> a count or a group-by answers in one call however large the table is.
>
> Text matching is exact. Add "caseInsensitive": true to match whatever the
> capitals. An empty cell matches only "isNull". To keep or drop rows that
> appear in another table, use "inTable" or "notInTable". To find rows by a
> word when you do not know the column, pass "search".
>
> You get at most 200 rows and 5,000 cells a call. Name the columns you need
> in "select". The answer gives "total", the number of rows that matched,
> and a "cursor" for the next page. For more than a few pages, use
> table_export.

Parameters: `query` (the query document).

**`table_create`**. Summary: "Create a table with typed columns."

> Create a table in this team's database. Give it a name, one sentence
> saying what a row is, and its columns: for each a name, a type and what it
> holds. Types: text, integer, decimal, boolean, date, instant (a date and
> time), enum (a fixed list of choices). Everyone in the team can see and
> edit the table unless you name a project. If the team has no database yet,
> it is created now.
>
> Use a table for anything you will filter, count, update row by row or keep
> between runs. Use a spreadsheet for formulas and layout.

Parameters: `name`, `description`, `columns[]` (`name`, `kind`, `description`,
`options?`, `required?`, `unique?`), `projectId?`.

**`table_alter`**. Summary: "Change a table: add, rename or remove a column, rename or delete the table."

> Change a table's structure. One action a call: add_column, update_column
> (name, description, choices, or type), remove_column, restore_column,
> update_table (name or description), delete_table, restore_table.
>
> A type change converts every value. If some values would not convert, the
> call is refused with how many and some examples; repeat it with
> "emptyUnconvertible": true only if emptying them is what you mean. Removed
> columns and deleted tables are kept for 30 days and can be restored.

Parameters: `table`, `action`, and that action's fields.

**`table_rows_write`**. Summary: "Add, change or delete rows."

> Write rows in one table, up to 500 a call. Modes:
> - insert: new rows.
> - update: change named columns of rows you name by id. Other columns are
>   left alone.
> - upsert: insert, or update the row whose unique column "on" matches.
> - delete, restore: by id. Deleted rows are kept for 30 days.
> - updateWhere, deleteWhere: act on every row a filter matches. Count the
>   rows with table_query first and pass that number as "expectedCount"; the
>   call is refused if the count is different.
>
> Each row answers accepted or refused with the reason, so fix the refused
> ones and send only those again. Pass an "idempotencyKey" when you might
> repeat a call.

Parameters: `table`, `mode`, and that mode's fields.

**`table_import`**. Summary: "Make a table from a CSV or Excel file, or add its rows to a table."

> Import a file into a table: a file attached in this conversation, or a
> spreadsheet, CSV or Excel document you can read. First call with only the
> source to get the proposed columns and types. Check them, then call again
> with "start": true and any corrections. Large files import in the
> background; the answer gives an import id, and calling again with that id
> reports progress and any skipped rows.

Parameters: `source` (`{ attachmentId }` or `{ pageId, sheet? }`), `importId?`,
`start?`, `firstRowIsHeadings?`, `name?`, `intoTable?`, `columns?`.
`firstRowIsHeadings`: "Set false when the file has no heading row. Its first
row is then data, and columns are named Column 1, Column 2 and so on unless
your mapping names them." The same switch is `firstRowIsHeadings` beside
`sheet` in the preview's body and the start's `source`, true when absent.

**`table_export`** (safe; produces a file). Summary: "Export a table or a query's result as CSV or Excel."

> Write a whole table, or every row a query matches, to a CSV or Excel file
> and post it in this conversation or save it to Documents. Use it when a
> person needs the rows themselves, or when you need more than a few pages.

Parameters: `table`, `query?`, `format`, `saveTo?`.

**`table_view_save`**. Summary: "Save a query as a named view of a table."

> Save a query as a view that people open from the table: the rows you
> filtered, sorted or summarised, under a name. Use it to hand a person the
> result of your work, so they see the same rows you did.

Parameters: `table`, `name`, `query`, `viewId?` (to replace one).

### The operating guide

Added where the `spreadsheets` guide lives, as the `tables` guide:

```text
Tables hold lists you filter, count and update: one row per thing, one typed
column per fact.

- Start with table_list, then table_describe. Use the column keys it gives.
- Ask the table, do not read it. A count, a group-by or a filter is one
  table_query call. Never page through a table to count it.
- A spreadsheet too large to read in one call is better imported as a table
  with table_import: you can then count, filter and update its rows without
  reading them all.
- Keep your working state in the table: add a column for what you checked,
  when, and what you found, and update the row as you go. The next run picks
  up where this one stopped.
- To find duplicates, group by the column and keep the groups with a count
  above 1. To leave out rows listed elsewhere, use notInTable.
- Before a change by filter, count the rows with the same filter and pass
  that count.
- When you finish work a person will look at, save it as a view with
  table_view_save and say its name.
```

### In the conversation

When `table_create`, a started `table_import` or `table_view_save` succeeds
in a run with a conversation, the server posts a table card: a
presentational pointer `metadata.tableRef` `{ tableId, viewId?, projectId? }`
(`projectId` when the table is limited to a project), written
only by the server like `outboxRequestRef`
([agent cards](../../standards/agent-cards.md)). The admin renders it from
`GET /api/tables/:tableId` for the viewer right now: the table's name, its
row count, and **Open table**. A viewer who may not read a project's table
is told which project it is for, from the project read a non-member already
has; the table itself still answers `not_available`.

## MCP tools

`api/src/mcp/tools/tables.ts` adds nine mirrors, each calling the same
`@nessie/team-data` function as the builtin with the paired person as the
actor. On a connection that reaches several teams each takes `teamId`, like
every other tool.

| Tool | Title | Effect | Scope |
| --- | --- | --- | --- |
| `nessie_table_list` | List tables | read | `documents_read` |
| `nessie_table_describe` | Describe a table | read | `documents_read` |
| `nessie_table_query` | Query a table | read | `documents_read` |
| `nessie_table_export` | Export a table | read | `documents_read` |
| `nessie_table_create` | Create a table | write | `documents_write` |
| `nessie_table_alter` | Change a table | write; delete for `remove_column`, `delete_table` and `emptyUnconvertible` | `documents_write` |
| `nessie_table_rows_write` | Write table rows | write; delete for `delete` and `deleteWhere` | `documents_write` |
| `nessie_table_import` | Import into a table | write | `documents_write` |
| `nessie_table_view_save` | Save a table view | write | `documents_write` |

`nessie_table_alter` and `nessie_table_rows_write` can delete, so each
declares `write` and classifies its arguments (`effectForInput`): the runner
follows the action or mode, and a call on the wrong runner is refused with the
name of the right one. `api/test/mcp-table-tools.test.ts` fails when a mode or
action has no runner. A paired program's `nessie_table_query` answers up to
1,000 rows a call, the person's own limit, because the result goes to the
person's own program and not into a Nessie run. `nessie_table_import` takes a
document or an inline attachment within `MCP_ATTACHMENT_MAX_BYTES`.
