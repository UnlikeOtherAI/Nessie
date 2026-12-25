# Tables: a database per team

Tables are a team's lists with typed columns, kept in a Postgres database that
belongs to that team alone. People edit them in Docs › **Tables**
(`/knowledge-base/tables`, and a project's in that project's Docs); agents
and paired programs use the `table_*` and `nessie_table_*` tools. This standard is what must stay true when anyone
changes this area. The design and its history are
[the plan](../plans/2026-11-17-team-databases/overview.md).

Where the code lives:

| Part | Where |
| --- | --- |
| Wire shapes, limits, tool ids | `packages/schemas/src/team-data.ts` and `packages/schemas/src/team-data/` |
| Settings | `packages/config/src/team-data-config.ts` |
| Placement, connections, format, tables, rows, queries, views, history, import and export | `@nessie/team-data` (`packages/team-data/src/`) |
| The placement record | Prisma `TeamDatabase` (`team_databases`), migration `20261117210000_team_databases` |
| Routes | `api/src/routes/tables/**`, `api/src/services/tables/**` |
| Agent tools | `packages/runtime/src/builtin-table-tools.ts`, `worker/src/run/pa-tools/table-*.ts`, `worker/src/run/table-tool-dispatch.ts` |
| MCP mirrors | `api/src/mcp/tools/tables.ts` |
| Interface | `admin/src/components/features/tables/**`, `admin/src/navigation/tables-surfaces.ts`, the Docs doorways in `admin/src/components/features/knowledge/finder/**` |

## Where people find tables

Tables are part of Docs; there is no rail section for them
([interface](../plans/2026-11-17-team-databases/interface.md#where-it-lives)).

- **The team's list** is `/knowledge-base/tables`, a page of Docs opened from
  the **Tables** row in the Docs browser (`FinderRootColumn`,
  `buildDocumentsTreeModel`). **New** → **Table** in Docs' New menu and in a
  folder's right-click menu (`new-file-types.ts`) opens New table there; the
  table is not kept in the folder.
- **A project's list** is `/projects/:projectId/docs/tables`, opened from the
  **Tables** row at the top of the project's Docs. It is the same
  `TablesHome`, narrowed to the project's tables on the client. That is the
  explicit filter the project asks for, inside what the reader may already
  read (`tableAccess`); it widens nothing. A table made or imported there
  starts as the project's (`initialProjectId`, the import's audience).
- **The address decides the list.** `useTablesPaths` reads the pathname: a
  table opened from a project's list keeps the project's address, so its
  rows, its import and its Back stay in the project. A copied link and a
  conversation card name `tablePagePath`, the team address. Recently deleted
  is the team's from either list.
- **Every Tables screen passes `onBack`**, so a wide layout draws Back to the
  list too: with no rail row, it is the only way back.

Tests: `admin/test/tables-navigation.test.ts` (no rail section; the team's
and a project's surfaces and their Backs; the addresses a screen's links use;
the Docs row only with Tables on), `admin/test/finder-menu.test.ts` (New →
Table in the registry and a folder's background menu).

## Editing in the grid

A cell's save never makes the person wait for the server
(`admin/src/components/features/tables/grid/`):

- **The value is drawn at once.** `useOptimisticCells` lays this tab's
  changed cells over the rows it read (`cell-overlay.ts`); a cell leaves the
  overlay once a read carries its row at the version its save answered with,
  or at once when the save was refused. A version conflict shows the other
  person's value, as before, with **Use mine**.
- **Saves go out in order.** `useRowWrites` sends every row write one at a
  time and remembers the version each row's accepted write answered with, so
  a second edit of a row names it and is not refused as someone else's.
- **One read after a run of writes.** The grid's writes use
  `useWriteTableRows(tableId, { refresh: false })`; the rows, detail, history
  and list are read again once the last queued write has settled
  (`refreshAfterRowWrites`). Every row write carries the mutation key
  `tableKeys.write(tableId)`: a `table.changed` heard while one is in flight
  waits for that read, and the tab's own write coming back (`seq`) reads
  nothing.
- **A refusal reopens the cell** with what was typed and the reason; while
  another cell is being edited it is a toast instead.
- **A Yes/No cell** always draws its box, centred, empty for No and for a
  cell never set.

Tests: `admin/test/tables-grid-overlay.test.ts` (the overlay's rules),
`admin/test/tables-grid-cells.test.ts`.

### In the iPad, iPhone and Android apps

An open table is a grid on a tablet, wherever the table's own area is at least
`NessieSize.readableWidth` wide. Narrower than that, and on every phone, it is
the list of records, and the page's menu has **Show as a table**.

- The grid is the design system's `NessieSheetGrid`, the one spreadsheets use,
  given records: named headers, ticks, a square editor and a refusal per cell.
  `TableGridModel` holds the cells, the editor and paste, and `TableRowWrites`
  the queue, with the overlay's rules in `TableCellOverlay`; Swift and Kotlin
  files share these names.
- Column widths are the view's `layout.widths`, or the person's own on this
  device for All rows. A resize in a saved view changes it for everyone who opens it.
- A column is moved with **Move left** and **Move right** in its header's menu
  and renamed in **Edit column**. The web drags the header and renames in place.
- A pasted block that runs past the last row adds rows. The web leaves those
  lines out.
- Leaving the grid or the page with a cell open saves it. A value the column
  cannot hold is given up.

Tests: `mobile/test/tables-native/grid.swift` and `TableGridLogicTest.kt`.

## One database per team, made on first use

- **A team's tables live in that team's own database.** The database and its
  login role are both named `ntd_` and the team id's 32 hex digits
  (`placement/names.ts`), so a retry, a race and a restore all find the same
  one.
- **It is created on first use and never by a read.** Only two operations
  call `ensureTeamDatabase` (`placement/ensure.ts`): creating a table
  (`catalog/tables.ts`) and starting an import (`transfer/start.ts`). Listing
  tables, reading the status (`getTeamDatabaseStatus`) and previewing an
  import never create one. A team with no placement row answers
  `database: "none"` and an empty list.
- **Creation is repeatable.** Each step tolerates what an earlier attempt left:
  an existing role gets a fresh password, an existing database is adopted, a
  duplicate-database error is success. Two racing requests queue on a session
  advisory lock keyed on the team (`placement/admin.ts`); one that waits more
  than 20 seconds answers `database_being_created` (409, `Retry-After: 2`). A
  failed attempt marks the row `failed` with a `failureCode` (`permission`,
  `server_unreachable`, `capacity`, `unknown`) and is retried by the next call
  that needs the database, at most once every 30 seconds per team. Nothing is
  cleaned up by hand.
- **A restore of the main database to before a team's database existed loses
  nothing.** The placement row is gone, the database is still on the server;
  the team's next table creation adopts the role and the database by name and
  resets the password.

Tests: `packages/team-data/test/team-databases-db.test.ts` (status never
creates; ten concurrent calls create once; a failed row retries after 30
seconds; an existing database is adopted; dropping is repeatable),
`packages/team-data/test/tables-columns-db.test.ts` (the first table creates
the database), `packages/team-data/test/transfer-import-db.test.ts` and
`api/test/tables-transfer-routes-db.test.ts` (a preview creates none),
`api/test/tables-routes-db.test.ts` (a list on a team with no database creates
none).

## Every connection goes through the placement record

`teamId` → `TeamDatabase` → `serverKey` → the server list → a connection. No
code builds a team database address any other way. That is what lets a
database live on another server later with no change to the product, the
routes or the tools, which only ever name a team.

- The server list is configuration (`NESSIE_TEAM_DATA_SERVERS`), because its
  admin addresses carry passwords. Unset, there is one server, `primary`, at
  the main database's address with the database name replaced by `postgres`.
  New databases go to `NESSIE_TEAM_DATA_NEW_ON`. Settings and defaults are in
  [configuration](../deployment/configuration.md#team-databases-tables).
- `createTeamDataConnections` (`connections/create.ts`) is built once per
  process by the API and the worker and closed in their drain. It holds no
  authority: the placement row is the truth, and a second instance reads the
  same row.
- At most `NESSIE_TEAM_DATA_POOL_MAX` team connections are open per process,
  across every team, because a Postgres connection belongs to one database and
  teams cannot share a pool (`connections/pool.ts`). A request past the cap
  waits up to 10 seconds, then answers `busy`. A released connection stays
  idle for 30 seconds keyed by team; idle connections close first when another
  team needs the slot. The connection sum is in
  [request timing](../deployment/request-timing.md#connection-pool-size).
- A row in `provisioning` answers `database_being_created`; `failed` and
  `archived` answer `database_unavailable`; `moving` serves reads and refuses
  writes with `database_moving`.

Tests: `packages/team-data/test/names-and-settings.test.ts` (the default
server and `NESSIE_TEAM_DATA_NEW_ON`),
`packages/team-data/test/team-databases-db.test.ts` (past the cap a request
queues, then answers `busy`).

## Creating a team database changes nothing anywhere else

Creating a team database revokes nothing and grants nothing on the main
database or on any other database. A Postgres login made at any time, before
or after the first team database, connects to the main database exactly as it
did, with no grant and no knowledge of this feature.

This was written after the first build revoked `CONNECT` on the main database
from `PUBLIC`, and a first fix granted it back by name to the roles that
existed then, which still left every later login needing a manual grant.
Ondrej ruled on 17 November 2026 that team databases gate nobody: the step and
its setting were deleted. A change that adds a `REVOKE` or a `GRANT` outside a
team's own database breaks this rule.

What a team role can reach:

- **Its own database, and only it.** `ensureDatabase` runs
  `REVOKE CONNECT ON DATABASE … FROM PUBLIC` on the new team database, so
  another team's role and any ordinary login are refused. This touches no
  existing login, because the database is new.
- **Nothing of Nessie's in the main database.** Postgres lets every role
  connect to every database, and that is left as it is. A team role that
  connected to the main database would be one more unprivileged login there:
  it owns nothing, holds no privilege on any table or sequence, and cannot
  create a table or a schema.
- **Never the main database by a query.** A session cannot change database,
  so a flaw in the query compiler stays inside the one team's database.

A `public` schema that still lets every role create objects (a database made
before Postgres 15, or restored from one) is left alone: closing it would take
that right from logins that have it today.

Tests: `packages/team-data/test/main-database-access-db.test.ts` (a login made
before or after a team database connects to the main one with no grant; a
team role in the main database reads no table and makes nothing; a team
database refuses every login but its own role), and
`packages/team-data/test/team-databases-db.test.ts`.

## The role's password is sealed and rotated

Each team database has its own login role with a random password, so a leaked
connection string opens one team, not all of them. The password is sealed
with the encryption key ring under the purpose `team-data.role`
(`TEAM_DATABASE_ROLE_SECRET_PURPOSE`) into `TeamDatabase.roleSecret`, never
logged, and opened only by the server when it connects. The role is created
with `CONNECTION LIMIT 8`.

The at-rest rotation re-seals it: `rotateTeamDatabaseSecrets`
(`api/src/services/team-database-secret-rotation.ts`), called by
`rotateDurableAtRestSecrets`, so the operator sequence in
[at-rest encryption rotation](../deployment/configuration.md#at-rest-encryption-rotation)
covers team databases with no extra step. Test:
`api/test/team-database-secret-rotation.test.ts`, including one that rotates,
retires the old root and opens a real team database.

## The bookkeeping is inside the team database

Everything about a team's data is in its own database, in schema `td`:
`td.meta`, `td.tables`, `td.columns`, `td.views`, `td.changes`,
`td.idempotency`, `td.imports`, and one real table `td.t_<hex>` per table a
person sees, with one `c_<hex>` column per column. The main database keeps no
copy. So:

- A backup, a restore and a move carry one consistent unit; a restored team
  database is consistent by itself.
- A column change and its bookkeeping commit in one transaction: adding a
  column is `ALTER TABLE … ADD COLUMN` and the `td.columns` insert together.
- Physical names never change. Renaming a table or a column changes one
  bookkeeping row. Views name columns by id, so a rename never breaks a saved
  view; a view served after one of its columns was removed comes back with
  `dropped`.

## Format migrations are additive and applied on open

The bookkeeping schema is versioned in code
(`packages/team-data/src/format/migrations.ts`), one numbered step each, never
edited after it ships. A database is brought up to date when it is next opened
(`applyTeamDataFormat`, `format/apply.ts`), under a transaction-scoped
advisory lock, so a deploy never waits on the number of teams and two
processes opening one database apply each step once.

Two builds overlap on one database during a deploy, so a step is additive: a
new table, a new nullable column, an index. `td.meta.min_reader_version` is
raised only by a step that an older build truly cannot read; a build below it
answers `database_unavailable` and writes nothing.

## Who may read and edit a table

One function decides for a person, an agent run and a paired program:
`tableAccess` in `packages/team-data/src/access.ts`. It adds no grant, no role
and no sharing list.

| Table | Who may read it, edit its rows and change its columns |
| --- | --- |
| The whole team's (`projectId` empty) | Every member of the team |
| Limited to a project | Whoever reads that project's content in full (`projectContentReadLevel(...) === 'full'`): everyone in the team for a public project; its members and organisation owners and admins for a protected one |

- **The selected team picks the database.** That lookup grants nothing, and a
  table id from another team is not found, because it is not in this
  database. Teams are wholly independent
  ([team model](team-model.md#the-team-is-the-data-boundary)).
- **A table the viewer may not read answers as a missing one**: absent from
  every list, `not_available` (404) by id.
- **Reading and writing are one permission**, the equal-rights rule boards
  follow. Undo and history are the safety net.
- **Widening a project's table to the whole team is a person's**, in Table
  settings, and only one who may modify that project (`canModifyProject` from
  `@nessie/team-admin`, passed into `resolveTableViewerForUser` because
  importing that package into `@nessie/team-data` exhausts the compiler's
  heap). No agent tool can make that change. Narrowing to a project is an
  ordinary edit.
- **Emptying the bin is an organisation owner's or admin's**
  (`POST /api/v1/tables/bin/empty` requires `requireOrgAdmin`). It is the one act
  with no undo.

An agent's run (`worker/src/run/pa-tools/table-viewer.ts`):

| Run | Reads and writes |
| --- | --- |
| A person is live in it | What that person may, in the run's team |
| Nobody is live (a schedule, a trigger, ticket work, one agent asking another) | The team's tables, and a project's tables only when the run's room is in that project |

The agent is always the actor, so a change is recorded as the agent's, with
its run. The tools are in the `tables` category of the agent's tool policy and
are never held by a customer's, a website visitor's or an untrusted event's
wake.

Tests: `packages/team-data/test/history-access-db.test.ts` (a project's
table, another team's, a public project's), `api/test/tables-routes-db.test.ts`
(another team's table id is not found; a protected project's table is its
members'; only an owner or admin empties the bin),
`worker/src/run/pa-tools/table-tools.test.ts` (an unattended run reads a
project's table only from that project's room; a live person's run reads what
that person may; the wakes that hold none of the tools).

## A read stamps the table's audience; a write is a publication to it

Table reads feed the run's `ConsumedSourceSink`
([disclosure boundaries](disclosure-boundaries.md)), in
`worker/src/run/pa-tools/table-disclosure.ts`:

- A read of the team's table stamps `team:<teamId>`, as `clients_outbox_read`
  stamps the team. A read of a project's table stamps `project:<projectId>`.
- `table_list`, `table_describe`, `table_query`, `table_export` and any write
  whose result returns row contents are reads. So is a write's own filter: an
  `inTable` lookup in a call reads the table it looks into.
- So a run that read the team's list may still prepare messages into the
  team-wide Outbox ([source admission](clients-outbox.md#agent-tools)).

A write is gated on what the run has read, before anything changes
(`assertTableWriteShareable`), by
[requester authority](disclosure-boundaries/requester-authority.md), as the
Outbox is. Everything in the sink, plus what the call reads itself (its
filters' tables, an import's file), must be the table's audience's to read, or
the person whose live turn the run serves must be in that audience and able
to read every other source right now. For the team's table the audience is
the team (`teamAudienceBeyondTeamReadable`); for a project's table, everyone
who reads that project, so that project is implied and the person asking must
read it too. A public project of the team, an ordinary public room of the team
and a team-readable agent are the team's; a protected project's material, a
private room and a document with narrower readers need the person asking.
A person who dictates rows to a shared agent in their own direct conversation
writes them; who wrote a private conversation does not matter, only whether
the person asking can read it. A private room the call itself reads (an
import's file posted there) but the run had not read is an ordinary source
the person asking must be able to read, for the Personal Assistant too; the
Personal Assistant's own conversation stays its owner's. A run nobody is
asking in writes only from the audience's own material. The refusal is
`teamAudienceRefusal`'s wording: which kind of source stops it, and that a
person who may read it can add it to the table themselves. Every release and
refusal is audited as `disclosure.write_release`.

Tests: `worker/src/run/pa-tools/table-tools.test.ts` (a run that read only
team or public material writes; a protected project's document refuses the
team's table and is allowed into that project's table; a filter into a
protected project's table cannot write the team's table; the gate leaves
table writes to their handler; an unattended run carrying a private
conversation is refused, and the Personal Assistant's own is not; reads stamp
the team or the project; a run in a public room of a protected project writes
that project's table, and a run in a private room of that project with nobody
asking is refused with the plain reason), `table-import-source.test.ts` (an
import's private room the run had not read refuses either table, for the
Personal Assistant too), `worker/test/db/requester-authority-team-surfaces.test.ts`
(the person asking releases what they can read into the team's table and
their project's; a teammate who cannot read it, one outside the project and
a run nobody's turn is open in are refused),
`packages/team-data/test/tools-db.test.ts`.

## No SQL reaches a team database

No SQL written by a person or a model is ever sent to a team database. A query
is one closed document (`records` or `aggregate`), validated by
`validateQuery` and compiled by the pure `compileQuery(query, catalog) →
{ text, values }` (`packages/team-data/src/query/`):

- Every identifier in the statement is a physical name from the bookkeeping,
  quoted by `quoteIdent` (`identifiers.ts`), which refuses anything that is
  not a physical identifier rather than escaping it.
- Every value is a bound parameter. `contains` and `startsWith` treat the
  value literally; there is no pattern syntax.
- A field resolves only against the table's live columns and reserved keys;
  an unknown one is refused with its JSON pointer and the table's column keys.
- The structural limits are fixed: 64 predicate nodes, depth 2 below the
  root, 16 items in a group, 100 `in` values, 32 KiB the document.
- A cursor is a keyset position signed with the key ring (`query/cursor.ts`),
  valid only with the same query.
- Plain-language questions (`api/src/services/tables/query-draft.ts`) give the
  model the columns, the other readable tables and the query document's
  grammar that `table_query` offers agents, never rows, and return a
  query document the person reads back and runs. No code inspects the
  person's words.

A raw SQL passthrough, or a SQL-like text form that does not compile to this
document, would bypass per-table access and is not allowed.

Tests: `packages/team-data/test/query-validate.test.ts` (every rule and
limit), `packages/team-data/test/query-compile.test.ts` (each operator, and
"hostile strings": a hostile column name, table key and value cannot change
the statement), `packages/team-data/test/names-and-settings.test.ts` (only
physical identifiers are quoted), `api/test/tables-query-draft.test.ts`.

## A query never writes

Every query runs through `withTeamDatabase(teamId, "read", …)`, which opens
`BEGIN TRANSACTION READ ONLY` with `SET LOCAL statement_timeout` of 10 seconds
(`connections/create.ts`). "A query cannot write" is enforced by Postgres, not
only by the compiler. A query that runs out answers `query_too_slow` (422).
Writes use `mode: "write"` and a read-write transaction. Each team database
also carries `statement_timeout = 15s` and
`idle_in_transaction_session_timeout = 30s`.

Test: `packages/team-data/test/team-databases-db.test.ts` (a read-mode
connection refuses a write).

## Limits

Checked before the work, with a refusal that names the limit and the remedy.

| Limit | Default | Where it is set |
| --- | --- | --- |
| Tables per team | 200 | `NESSIE_TEAM_DATA_MAX_TABLES` |
| Columns per table | 300 (at most 1,600) | `NESSIE_TEAM_DATA_MAX_COLUMNS` |
| Rows per table | 250,000 | `NESSIE_TEAM_DATA_MAX_ROWS` |
| Database size | 2 GiB | `NESSIE_TEAM_DATA_MAX_BYTES` |
| Text in one cell | 32 KiB | `TABLE_FIXED_LIMITS` |
| Rows per write call | 500 | `TABLE_FIXED_LIMITS` |
| Rows per `updateWhere` or `deleteWhere` | 50,000 | `TABLE_FIXED_LIMITS` |
| Query time | 10 s | `TABLE_FIXED_LIMITS` |
| Rows and cells one agent call receives | 200 rows, 5,000 cells | `TABLE_FIXED_LIMITS` |

`TABLE_FIXED_LIMITS` is in `packages/schemas/src/team-data/limits.ts`. A
limit refusal is 422. Database size is `pg_database_size`, read on a write at
most every five minutes and kept on the placement row
(`connections/size.ts`); a write that finds the database over its size is
refused, while deletes and restores still work. A paired program's
`nessie_table_query` has no agent answer limit: it gets a query page, up to
1,000 rows, because the result goes to the person's own program.

There are no secondary indexes on table columns. The row limit is what keeps
an unindexed filter inside the query time; raising it needs indexes first.

Tests: `packages/team-data/test/tables-columns-db.test.ts` (tables per team,
columns per table, rows per table), `packages/team-data/test/rows-db.test.ts`
(text over 32 KiB), `packages/team-data/test/transfer-import-db.test.ts` (a
file past the row limit at start).

## Undo and history

- Deleting rows stamps `_deleted_at`, removing a column stamps `removed_at`
  and keeps the physical column, deleting a table stamps `deleted_at`. Each is
  restorable for 30 days. A restored column or table whose key was taken
  meanwhile gets a new key (`seats_2`).
- `updateWhere` and `deleteWhere` need `expectedCount`, the number the caller
  counted with the same filter and search. A different count refuses and
  answers the real one. This is what stops an agent emptying a table with a
  filter it got wrong.
- `update` with `ifVersion` refuses a row whose version moved on and answers
  the row as it is now, naming who changed it.
- A repeated `idempotencyKey` by the same actor within a day answers the first
  result and writes nothing.
- Every write appends one `td.changes` row in the same transaction, naming
  the actor (`user:<id>`, `agent:<id>` or `system`) and the run. Saving or
  deleting a view writes no history entry: a view is a way of looking, not
  data.
- The purge (`team-data.purge`) ticks hourly under the sweep lock
  (`worker/src/control/team-data-purge-sweep.ts`); each team database purges
  at most once in 20 hours, removing what is older than 30 days and
  idempotency rows older than a day. Emptying the bin early is the
  organisation owner's or admin's.
- After a write commits, the route or the tool publishes `table.changed`
  `{ tableId, seq }` on the team scope. It carries no content and is a hint: a
  lost one costs a stale screen until the next focus, never data.

Tests: `packages/team-data/test/rows-db.test.ts`,
`packages/team-data/test/rows-filter-db.test.ts`,
`packages/team-data/test/tables-columns-db.test.ts`,
`packages/team-data/test/history-access-db.test.ts`,
`api/test/tables-rows-routes-db.test.ts` (a write publishes `table.changed`
with no content; a refused version names who changed the row),
`api/test/tables-changed-compat.test.ts`.

## The off switch

`NESSIE_TEAM_DATA=off` turns Tables off on a deployment. `GET /api/auth/me`
answers `features.tables: false` and the admin hides the Tables rows in
Docs, New → Table and every other doorway, and the Tables addresses answer
the shared not-found page (`useTablesEnabled`). Every `/api/v1/tables` route
answers `not_available` before anything opens a team database. The agent
tools go too: a run is offered none of the `table_*` builtins (they are in
its withheld set, `resolveWithheldRunToolIds`, so they never reach its
catalog), and a paired program's MCP listing has none of the
`nessie_table_*` mirrors. A call that reaches a table tool anyway answers
"Tables are not available on this deployment.", and the purge sweep does not
start. Nothing is created while the switch is off.

Tests: `api/test/tables-routes-db.test.ts` (with Tables off every route
answers `not_available` and nothing is created),
`api/test/tables-routes-refusals.test.ts`,
`worker/src/run/pa-tools/table-tools.test.ts` (with Tables off a run is
offered none of the table tools), `api/test/mcp-table-tools.test.ts` (the
mirrors are listed only when Tables are on).

## Import and export

- **The preview stores nothing.** `POST /api/v1/tables/imports/preview` reads the
  header and a sample, proposes a name, a key and a type per column, and
  creates no database and no record. Looking at a file is not using Tables.
- **The first row is the headings unless the request says not.** The
  preview, the start and `table_import` take `firstRowIsHeadings` (true when
  absent; in the HTTP routes beside `sheet` in the source). False reads the
  first row as data and counts it, knows the columns by their place only (as
  many as the widest row) and proposes Column 1, Column 2 and so on. The
  import records the setting with its source (`td.imports.source`), so start
  and the job read the file the same way; the admin's import screen has the
  switch "The first row is the headings" and names the columns in the
  person's language.
- **Start trusts nothing it sent back.** Start reads the file's headings again
  and refuses a mapping that names a column the file does not have (without
  a heading row, a column past the widest row), then
  creates the database if needed, records the import in `td.imports` and
  queues the `team-data.import` worker job, which inserts 500 rows a
  transaction and records `rows_done` after each. Any worker resumes a job
  that died from `rows_done`. A row that fails a check is skipped and recorded
  with its row number and reason, up to 1,000.
- File parsing stays with the caller: the hardened CSV and Excel readers live
  in `@nessie/knowledge`, which `@nessie/team-data` does not import. A
  Documents spreadsheet is imported at its last saved version.
- **Export** (`exportTable`) runs a query without the page limit as a
  streamed cursor and writes CSV or Excel through the `FileService`. Decimals
  are written as numbers and dates as dates.
- The agent tools `table_import` and `table_export` are specified in
  [access and agents](../plans/2026-11-17-team-databases/access-and-agents.md#agent-tools)
  and run the same functions as the routes, with the actor carried on the
  job: a person, or an agent and its run.

Tests: `packages/team-data/test/transfer-preview.test.ts`,
`packages/team-data/test/transfer-import-db.test.ts`,
`packages/team-data/test/transfer-export-db.test.ts`,
`api/test/tables-transfer-routes-db.test.ts`.

## Deleting and moving a team database

Nessie does not delete teams: a team is archived and permanent deletion is
held ([team archives](../testing/team-archives.md)). `dropTeamDatabase`
(`placement/drop.ts`) drops the database and the role and deletes the
placement row, each step tolerant of an earlier attempt. The tests use it, and
it is the one call permanent team deletion must make when that ships. It is
reachable from nowhere else.

Moving a database to another server is designed in
[storage](../plans/2026-11-17-team-databases/storage.md#moving-a-database-to-another-server)
and not built. The placement record, the server list and routing every
connection through them are built, and the `moving` state is honoured.

## Backup

A volume snapshot or a physical base backup of the Postgres cluster includes
every team database. A logical dump of the main database alone does not. What
a logical backup must include, and how one team is restored, is in
[operations](../deployment/operations.md#team-databases).

## The sheet

A table's grid and its summary are drawn as a spreadsheet's sheet: white, thin
grey gridlines, a light grey header row and row-number column, the cursor's
column and row lit in the headers, and a square editor over the cell. It stays
white in every theme, dark ones included, as a spreadsheet's sheet does under
a dark office theme; the page around it keeps the theme. The sheet element
carries `data-theme="daylight"`, as the Documents workbook does, so a pill, a
link or an editor on it reads on white, and the colours only a sheet draws are
the `--sheet-*` tokens on `.table-sheet` in `admin/src/styles.css`. Menus,
popovers and dialogs open in a portal and keep the selected theme. The phone's
row list and row page follow the theme like any other page. In the apps the
grid follows the theme too, as a spreadsheet's does there.

## Verification

The focused checks are in [the Tables gates](../testing/focused-gates/tables.md).
