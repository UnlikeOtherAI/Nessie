# Team databases: the build

Part of [the plan](overview.md). The integration branch is
`t3/team-agent-tables`. Each tranche is one builder in its own worktree and
branch, created from the integration branch after the tranches it depends on
have been merged there.

## Rules for every tranche

- Work only in your own worktree, on your own branch. Commit only your
  tranche, push every commit, and report the branch and the final commit.
  Open no pull request and merge nothing.
- Edit only the files your tranche owns. If another tranche's file must
  change, say so in your report and leave it.
- Read before you write: `AGENTS.md`, this plan's pages your tranche names,
  and the neighbouring code your tranche is modelled on. Match its style.
- This computer runs no heavy job: do not install the workspace, build,
  run a test suite or start a dev server here. Push, and use the branch's CI
  run on GitHub as compiler and test runner (`gh run list --branch <branch>`,
  `gh run view <id> --log-failed`). Fix what it reports and push again until
  Lint, Type Check, Build and Test are green for your changes.
- The repository-rule lints are plain Node scripts that need no install and
  run in seconds, so run them here before you push: the `node scripts/…mjs`
  steps of the root `lint` script in `package.json` (release notes, markdown
  structure, breakpoints, translations, layers, test globs, local state,
  migrations). The navigation-surfaces lint needs installed packages, so CI
  runs that one. CI's Lint job stops at the first script that fails.
- 500 lines a file, strict lint, no fallback that hides a failure, one
  shared function behind a route, a worker tool and an MCP tool.
- Every identifier in SQL sent to a team database comes from the
  bookkeeping's physical names, quoted; every value is a bound parameter. A
  person's or a model's string is never concatenated into SQL.
- Every read that enters a run's context feeds the `ConsumedSourceSink` in
  the same change.
- Intent is judged by a model. Code acts on structural facts only.
- Tests: write what your tranche names. Database tests export nothing
  global, create their own team ids, and drop the databases they create.
  A test file outside the package's test glob never runs: check the glob.
- User-visible admin strings go in all seven locales (`cs de en-GB en-US es
  fr it`), in the namespace your tranche owns, and `pnpm lint:translations`
  must stay green. The interface never shows a server `message`; it maps a
  refusal's `code` to its own translated sentence.
- Tool descriptions, the operating guide, the draft instructions and the
  interface copy are fixed in this plan. Use them as written. If one cannot
  work as written, say so in your report; do not reword it yourself.
- Report: what you built, each check with the command or CI run, where it
  ran and its result, and what you could not check.

## Tranches

### F. Foundation (first, alone)

Everything the others share, and the storage layer.

- `packages/schemas/src/team-data.ts` and its test: every wire shape in
  [data and queries](data-and-queries.md) and the API shapes in
  [access and agents](access-and-agents.md). Exported from the package index.
- `TOOL_CATEGORIES`: the `tables` entry, after `spreadsheets`.
- `packages/team-data`: the package (manifest, tsconfig, test script and
  glob like `packages/knowledge`), `src/types.ts` (`TeamDataDeps`,
  `TeamDataConnections`, `TableActor`, `TableViewer`, `TableCatalog`), and
  one empty barrel per area for the later tranches to fill:
  `src/catalog/index.ts`, `src/rows/index.ts`, `src/history/index.ts`,
  `src/query/index.ts`, `src/views/index.ts`, `src/transfer/index.ts`. The
  root `src/index.ts` re-exports every area and is not edited again.
- `src/placement/**`, `src/connections/**`, `src/format/**`: everything in
  [storage](storage.md) up to and including format migration 1,
  `ensureTeamDatabase`, `getTeamDatabaseStatus`, `dropTeamDatabase`,
  `createTeamDataConnections`, `withTeamDatabase`, the size check.
- Prisma: `TeamDatabase`, its enum, the back-relations, and migration
  `20261117210000_team_databases`.
- `packages/config`: the four settings.
- Boot wiring: the API and the worker each build one `TeamDataConnections`
  and pass it where route and tool dependencies are built (`RouteDeps`, the
  worker's tool runtime context), and close it in their drain.
- Tests: the settings parser; names from a team id; `ensureTeamDatabase`
  creates once under ten concurrent calls; a `failed` row retries and
  succeeds; an existing database is adopted; a team database refuses every
  role but its own; a read-mode connection refuses a write; the connection
  cap queues; `dropTeamDatabase` is repeatable.

### Two fixes made on the integration branch after F

Both block the integrated branch and landed directly on
`t3/team-agent-tables`, which owns the placement record once F was merged.

- **Main database access.** Creating a team database changes nothing on the
  main database: no `CONNECT` is revoked from `PUBLIC` and none is granted,
  so a login made before or after connects with no manual step. F revoked
  it; a first fix granted it back by name to existing roles, which still
  left later logins needing a grant; Ondrej ruled that out, and the step
  and its settings field are deleted. What a team role can reach is in
  [storage](storage.md#what-a-team-role-can-reach). Tests against real
  Postgres: `packages/team-data/test/main-database-access-db.test.ts`.
  Nothing of this reached `main`, so no installed database needs repair.
- **Key rotation.** `TeamDatabase.roleSecret` is re-sealed by the existing
  rotation: `api/src/services/team-database-secret-rotation.ts`, called by
  `rotateDurableAtRestSecrets`. Tests, including one that rotates, retires
  the old root and opens a real team database:
  `api/test/team-database-secret-rotation.test.ts`.

### Added to the contract after F began

F was started from the first version of this plan. Three members were added
afterwards and belong to the tranche named, which adds them to
`packages/schemas/src/team-data.ts` with their tests: `search` on both query
modes (E2); row ids in the type-change preview and in the `required` and
`unique` refusals (E1); `projectId` on the table card's pointer (TOOLS).

### What the docs tranche handed on

Merged: `docs/standards/team-tables.md`, the `AGENTS.md` signpost (still
950 lines), `docs/testing/focused-gates/tables.md`, the deployment notes,
the known limits and the website page `/docs/tables` in all 41 languages.
It was written before the tools' second half and the fix tranche, so the
fix tranche brings three statements up to date in the standard and the
website page: the off switch removes the tools too; the two room cases are
pinned by tests; and the import has its heading-row switch. The website
page has no pictures yet; four places for them are named in its report and
the fixture behind `test:e2e:tables` can produce them.

### What the fix tranche handed on

Branch `t3/team-tables-fix`, from the integration branch at `2db1d64100`.

- **The first row is the headings.** `firstRowIsHeadings` (true when
  absent) sits beside `sheet` in `TableImportSourceRequestSchema`, so the
  preview's body and the start's `source` carry it; `table_import` and
  `nessie_table_import` take it as a top-level parameter
  (`TABLE_IMPORT_FIRST_ROW_DESCRIPTION`, the plan's words), and their `source`
  is `TableImportFileRequestSchema`, without it. The import stores it in
  `td.imports.source`, so start and the job read the file alike; the job's
  payload stays ids only and reads the setting from that record. Without a
  heading row the columns are known by place, as many as the widest row, and
  start refuses a column past it at `/mapping/N/source`. The proposal and
  the import answer `firstRowIsHeadings`. The admin keeps the switch in the
  address (`?headings=no`), reads the file again when it changes, and names
  the columns "Column 1" in the person's language
  (`tablesTransfer:import.columns.placeName`).
- **Operating guide.** The `tables` guide has the spreadsheet sentence, and
  [access and agents](access-and-agents.md) mirrors it and the parameter.
- **A deleted table is read where it stands.** `GET /api/tables/:tableId`
  answered `not_available` for a table in the bin, so the table page's "This
  table was deleted" with Restore table appeared only in the fixture. It now
  answers a table in the viewer's Recently deleted with `deletedAt` set
  (`readTableDetailResponse`); one emptied from the bin, or one the viewer
  may not read, stays `not_available`.
- **Card.** So the card says "This table was deleted" only for a table that
  answers `deletedAt`; any other it cannot read says "You can't open this
  table." (`card.cantOpen`).
- **History.** A column whose name is gone has sentences of its own
  (`columnRemoveUnnamed` and the add, change and restore ones): "removed a
  column".
- **Docs.** The standard and `/docs/tables` in 41 languages say the off
  switch removes the agent tools and the MCP mirrors, name the two room tests,
  and describe the heading-row switch.
- **First-time screen.** The code was right (the link shows only when the
  bin holds a table); the fixture gave a team with no database a full bin.
  It now gives `list=first` an empty one, and the journey checks the link is
  absent.
- **What the browser found** (`test:e2e:tables` on Maxis, 1280 and 390 px,
  now green; it records every failing screen and journey with a picture
  instead of stopping at the first). The bar's Filter, Sort, Columns and
  Summarise popovers had no surface, so their controls sat on the grid; they
  now have one, and on a phone each opens as a bottom sheet behind Filter,
  Sort and ⋯, as the plan says (`.admin-button`'s own display had beaten the
  `hidden` that was meant to move Columns and Summarise into the ⋯). Views
  on a phone scroll sideways instead of collapsing into a menu. A column's
  first width fits its name ("Capa…", "R…" before). The three search fields
  use the shared `CatalogueSearchInput`, which draws the magnifier their
  padding left room for. A choice card's hidden radio is held inside its
  card (`ChoiceGroup`), which had made a long phone page taller than the
  screen. The deleted-table sentence keeps the page gutter on a phone.
- **Pictures on `/docs/tables`.** Four, from the fixture's demo data, in
  `web/public/media/tables/`, captioned in every language: New table, Check
  the columns, a filter, History.
- **The real journey** (`test:e2e:tables:real`, documented in
  [the Tables gates](../../testing/focused-gates/tables.md#real-journey-local-only))
  ran on Maxis against a throwaway Postgres: first-time screen, first table
  (team database made), a 300-row import and a 40-row import with no heading
  row, filter, summary, Ask a question with the mock model, a cell edit, a
  row deleted and restored from History, an export and the history. In one
  of four runs the grid behind a just-opened History drawer showed "We
  couldn't load these rows" with no failed request on the server; the next
  run, which waits for the rows first, did not show it. It is not explained.

### What the polish tranche handed on

Branch `t3/team-tables-polish`, from the integration branch at `13126d09e5`.
Fourteen defects a first-time-user review of the fixture pictures found,
each with a unit test where a decision lives in code and a screen or check
in `test:e2e:tables`:

- **Ask a question after Run.** The read-back and **Run** give way to what
  ran: a rows result reads "**Showing the rows** where …" (`readBack(query,
  context, 'shown')`), a count or a total keeps its answer line, and both
  carry **Change it**; the answer adds **Show these rows**, which puts its
  filter and search on the grid and on a phone closes the sheet. Editing the
  question brings back the unasked state (`useAskPanel`).
- **Save as a view** follows `offersSaveView`: on All rows while a filter,
  sort or summary is on; on a saved view only once its filter, sort, summary
  or columns changed. **Export these rows** still follows `hasRefinement`.
- **Import into a table.** Captions **In your file**, **Goes into**, **First
  values**, and the line "**4 columns have no match in Venues.** …"
  (`unmatchedCount`). **New column** was already in every dropdown.
- **Skipped rows say why** from the column's type (`skipped-reason.ts`): "Seats
  takes whole numbers.", "That is longer than Seats allows." and the rest; the
  generic sentence stays for a column whose type is unknown. See why and the
  downloaded CSV name the column by its name, not its key.
- **A table page that cannot load** is `TableOpenFailed`: heading, line,
  **Try again**, **Back to Tables**, with the section's title in the bar.
- **"That took too long"** says "Narrow the filter." only while a filter or a
  search is on (`gridLoadReason`).
- **Import, first step.** `KnowledgeDocumentPicker` takes an optional
  `spaceLabel` (a Knowledge file), so the fields read **Documents space** and
  **Spreadsheet, CSV or Excel file**.
- **A full table** (`isTableFull`): Add row, the grid's add line and Import
  rows are off.
- **Number columns** carry the hash (`hash`, added to the shared icon
  registry) in the header and the column dialog. The import's type is a
  native select, which draws no icon.
- **Row numbers** were one CSS colour all along: Windows ClearType coloured
  the edges of the thin, light 12 px digits differently for one and two
  digits. The number now has a layer of its own without a background, which
  Chrome draws with greyscale smoothing; the pictures measure one colour.
- **First-time screen**: the page bar holds neither Import nor New table
  (`showsBarActions`); the body's two buttons are the way in.
- **Export** with nothing narrowed or named offers only "The whole table
  (4,340 rows)" and the format (`exportChoices`).
- **Help rail** and [the interface](interface.md): whatever an agent
  deletes is kept for 30 days and can be restored.
- **Filter**: a condition with nothing to compare with ("is yes") ends at its
  operator, with its × on that line (`hasValueEditor`); the operator's width
  sits on a wrapper because the shared select always fills its container.

The query journeys moved to `admin/e2e/tables/run-query.mjs` to keep
`run.mjs` under 500 lines. The website's `filter` and `history` pictures were
taken again from the fixture.

### What the last interface tranche left

UI3b is merged: the import screens, the export dialog, the history drawer,
the conversation card, the Documents doorways and the off switch
(`features.tables`). Four things remain, for one last fix tranche after the
tools are merged:

- **"The first row is the headings."** The import always takes the first
  row as headings, so the switch was left out. A file with no heading row
  loses its first row and gets data as column names. The preview and the
  start take a heading-row option; without headings the columns are named
  Column 1, Column 2 and the first row is data.
- **The doorway from a spreadsheet that is too large.** The plan placed it
  on a 10,000-cell refusal in the spreadsheet import, which does not exist
  for a person: that limit is the agent tools'. The doorway is an agent's:
  the `tables` operating guide says a spreadsheet too large to read in one
  call is better imported as a table.
- **A card whose project the viewer cannot name** says "This table was
  deleted". It says "You can't open this table." instead.
- **A history entry for a column purged after 30 days** reads "removed the
  column a column". It reads "removed a column".

### What the IO tranche handed on

Merged: preview, start, the resumable import job, export, their four routes
and the admin's hooks (`usePreviewTableImport`, `useStartTableImport`,
`useTableImport`, `useExportTable`). Left for the second half of TOOLS:

- `startImport` and the job are a person's only. `table_import` needs the
  agent case: the job's payload carries the actor, a person or an agent and
  its run.
- `api/src/routes/tables/transfer.ts` built its own viewer and refusal
  sender because the API tranche's were not in its checkout. Join it onto
  `routes/tables/context.ts`, `respond.ts` and `services/tables/viewer.ts`,
  which also gives the import and export routes the Tables-off check.
- A failed import's reason is stored inside `mapping`. Give `td.imports` a
  `failure` column with format migration 2.

Accepted departures: file parsing stays with the caller, because the
hardened CSV and Excel readers live in `@nessie/knowledge`, which
`@nessie/team-data` must not import; a Documents page is imported at its
latest saved version; the skipped rows' CSV is built in the interface.

### What the tools tranche handed on

Merged, both halves: the nine `table_*` tools, their nine `nessie_table_*`
mirrors, one implementation behind both (`@nessie/team-data/tools`), and a
test that compares the two surfaces by name, arguments and read or write.

- **Tables off** withholds the tools from every run and the mirrors from
  every paired program, as it removes the section and the routes.
- **Rooms of a protected project** are pinned by two tests: a run in a
  public room writes that project's table; a run in a private room is
  refused with the plain reason. A public room of a protected project is the
  team's to read under `teamAudienceBeyondTeamReadable`, so its run may
  write the team's table too. That follows channel access as it is today.
- **An agent's import** runs as a job with the reach of an unattended run:
  the team's tables and its room's project's. A person's run that starts an
  import into another project's table has the job fail with `not_available`.
- **`nessie_table_export`** returns the file and takes no `saveTo`. An inline
  file in `nessie_table_import` that looks like it holds a credential is
  refused, as the upload route refuses it.
- **A failed import's reason** is the nullable `td.imports.failure`, added
  by format migration 2.

Not checked by a test: an import from a Documents page through a run,
saving an export to Documents, posting an export in a conversation, and an
inline import from a paired program.

### How the last tranches are split

- **TOOLS** runs in two halves: seven tools first, then `table_import` and
  `table_export` with the three items above.
- **UI3** is two tranches. **UI3a**: the four popovers, saving a view, Ask a
  question, live changes and the grid's gaps. **UI3b**: the import screens,
  the export dialog, the history drawer, the conversation card, the
  Documents doorways, and hiding the section when Tables are off. Each has a
  namespace of its own (`tablesQuery.json`, `tablesTransfer.json`).

### What the API tranche handed on

Merged. For the tranches that follow:

- Whether Tables are on is `features.tables` in `GET /api/auth/me`. The
  interface hides the section, its doorways and its routes when it is false.
- A served view carries `dropped`: the parts of it that named a column since
  removed.
- Every table and column change answers the table's detail.
- A team has no time zone, so relative dates are read in UTC.
- Statuses the plan had left open: `database_moving` and `busy` are 503,
  `query_too_slow` is 422.
- Tools and routes both publish `table.changed` after a write.

### What the grid left for the last interface tranche

UI2 is merged. These are gaps against [the interface](interface.md), and
UI3 closes them:

- **Type change before saving.** The dialog must say "All N values convert."
  or name the values that would be emptied before the person saves, not
  after a refused save. `previewColumnTypeChange` exists in the package; it
  needs a route and a hook.
- **Who changed the row.** The conflict toast says "Someone"; it must name
  the person or agent, from the row's own `updated_by`.
- **Deleting every row a filter matches** has no Undo and cannot carry the
  search. Its toast says where the rows went ("kept for 30 days in
  History"), and `deleteWhere` and `updateWhere` take `search` as a query
  does.
- **A failed request shows two toasts.** One sentence, the table's own.
- **Add row while a summary shows** goes back to the rows first.
- **Live changes**: refresh on `table.changed`, flash the changed cells, and
  the line "Scout is updating this table · See what changed".

### What E1 handed on

Merged, with `tableAccess` and the person's viewer. For the API tranche:
`resolveTableViewerForUser` takes `canModifyProject` from
`@nessie/team-admin` as an argument (importing that package into
`@nessie/team-data` ran the compiler out of memory), and wants the session's
admin role as `isOrganizationAdmin` for UOA organisations.

Accepted departures from the plan: a required column is a check that skips
deleted rows, not `NOT NULL`; type changes convert through each value's
text form, so more conversions exist than the plan lists; a restored column
or table whose key was taken gets a new key (`seats_2`); the purge job ticks
hourly and each team database purges at most once in 20 hours; emptying the
bin is a person's.

### What E2 handed on

Merged. Three things it left for the tranches that follow:

- `writeRows` (E1) takes a predicate compiler as a parameter and expects SQL
  over unqualified physical columns; `compilePredicate` (E2) writes SQL over
  an alias, `r` by default, and leaves out the live-row condition. The API
  tranche joins them inside `@nessie/team-data`, so `updateWhere` and
  `deleteWhere` use the one real compiler, with a database test that
  includes `inTable`.
- A saved view served after one of its columns was removed comes back as
  `{ view, dropped }`. The API tranche adds `dropped` to the wire shape.
- Saving and deleting a view write no history entry. That is accepted: a
  view is a way of looking, not data.

### E1. Tables, columns, rows, history (after F)

- `packages/team-data/src/access.ts`: `tableAccess` and
  `resolveTableViewerForUser`.
- `src/catalog/**`: list, get, create, update, delete, restore; columns add,
  update (with the type-change preview), remove, restore, reorder; quotas.
- `src/rows/**`: `writeRows`, all seven modes, value validation and
  normalisation per kind, idempotency.
- `src/history/**`: the change log writer and reader, the bin, `emptyBin`,
  `purgeExpired`, and the worker's daily `team-data.purge` job.
- Tests: every row of the column-changes table; each write mode and each
  refusal; `ifVersion`; `expectedCount`; idempotent replay; undo for rows,
  columns and tables; quotas; access for the team's and a project's table.

### E2. Queries and views (after F)

- `packages/team-data/src/query/**`: `validateQuery` (pure), `compileQuery`
  (pure), `runQuery`, the signed cursor, the anchor, refusals with pointer
  and alternatives.
- `src/views/**`: list, save, delete, translation between column ids and
  keys.
- Tests: a table-driven suite for the validator (every rule and limit, each
  refusal's code, pointer and alternatives) and for the compiler (each
  operator per kind, `caseInsensitive`, `inTable`, relative time against a
  fixed anchor, `search`, total ordering, aggregates with per-metric
  filters, `having`); integration tests that run the results against a real team
  database, including paging a table by cursor while rows are inserted; a
  test that a hostile column name, table key and value cannot change the
  statement.

### UI1. The section and the list (after F)

- Navigation: the section, its icon, `tables-surfaces.ts`, routes and lazy
  pages, the lint registrations a new surface needs.
- `admin/src/components/features/tables/api.ts`: the query keys and hooks
  for every `/api/tables` route, typed from `@nessie/schemas`. UI2 and UI3
  import it and do not edit it; if they need a hook that is missing, they
  say so.
- The list page in its four states, the New table dialog, Table settings,
  Recently deleted, the help rail, the table page's frame (title row, More
  menu, view tabs, the bar) with slots UI2 and UI3 fill:
  `TableGridSlot`, `TableQueryPanelSlot`, each rendering a placeholder
  component from the file the later tranche owns.
- Namespace `tables.json` in seven locales.
- The fixture: `admin/e2e/tables/`, flag `NESSIE_TABLES_E2E_FIXTURE`, with
  a query switch for every state of every screen in
  [the interface](interface.md), and `test:e2e:tables` in
  `admin/package.json`.

### API. Routes (after E1 and E2)

- `api/src/routes/tables/**` and their registration, except the import and
  export routes, which the IO tranche adds in a file of its own because it
  builds the functions behind them; the person's viewer;
  `api/src/services/tables/query-draft.ts` with the instructions as
  written; the `table.changed` realtime kind, inert first; route tests.
- Tests: each route's happy path and refusal codes; another team's table id
  is not found; a project's table is absent for a non-member; a list on a
  team with no database creates none; the draft's repair round and its
  three outcomes with a fake model.

### TOOLS. Agent tools and MCP mirrors (after E1 and E2)

- `packages/runtime/src/builtin-table-tools.ts` with the definitions as
  written, and their registration wherever builtins are listed.
- `worker/src/run/table-tool-dispatch.ts`,
  `worker/src/run/pa-tools/table-tools.ts`, the run's viewer, the
  disclosure stamps and the write gate, the `tables` operating guide, the
  table card post.
- `api/src/mcp/tools/tables.ts` and its registration.
- Tests: the four disclosure checks in
  [access and agents](access-and-agents.md); the agent row and cell limits;
  each tool once against a real team database; the MCP mirrors' effects,
  titles and scopes; a customer's wake holds none of the tools.

### IO. Import and export (after E1)

- `packages/team-data/src/transfer/**`: preview (with type suggestion),
  start, progress, the `team-data.import` worker job, `exportTable`.
- `api/src/routes/tables/transfer.ts`: the import and export routes.
- Tests: suggestion for each type; a workbook with several sheets; a
  preview on a team with no database creates none; resume after a killed
  job; skipped rows recorded; the row limit refused at preview and at
  start; export round-trips types.

### UI2. The grid (after UI1)

- `admin/src/components/features/tables/grid/**`: `TableGrid`, cell
  renderers and editors per type, the column menu and dialog, selection and
  the bulk bar, the footer, live refresh, every grid state, the phone list
  and the row page. Namespace `tablesGrid.json`.

### UI3. Queries, import, export, history (after UI1)

- `admin/src/components/features/tables/query/**` (the four popovers, the
  panel, the plain-language box, the sentence, Edit as text, saving a
  view), `.../import/**`, the export dialog, the history drawer, the table
  card in a conversation, the Documents doorways. Namespace
  `tablesQuery.json`.

### DOCS. Last

- `docs/standards/team-tables.md`: the standing rule, taken from this plan.
- `AGENTS.md`: one signpost sentence (the file is 946 lines against a cap of
  950 on a branch).
- `docs/testing/focused-gates/tables.md` and one linking line in
  `focused-gates.md` (997 lines against a cap of 1,000).
- Deployment: the settings in `configuration.md`, the connection sum in
  `request-timing.md`, the backup sentence in `operations.md`.
- The website docs section for Tables, per
  [the product docs skill](../../../skills/product-docs/SKILL.md) and
  [website localisation](../../standards/website-localisation.md).
- A release note under `admin/release-notes/2026/11/`.
- A superseded line at the top of `2026-08-31-agent-tables.md`.

## Order

1. F.
2. E1, E2 and UI1 together.
3. API, TOOLS, IO, UI2 and UI3 together.
4. DOCS, then the integrated check.

At most six builders run at once. The integrator merges each finished
branch into `t3/team-agent-tables`, resolves conflicts there, and checks
that no commit, file or requirement was lost before the next wave starts.

## The integrated check

- CI on `t3/team-agent-tables`: Lint, Type Check, Build, Test and the other
  required checks green.
- On Maxis, C: drive, one job at a time, after checking its load: the
  fixture journey `test:e2e:tables` headless at 1280 and 390 px, and one
  real journey against a local API and a throwaway Postgres: create the
  first table (the database is created), import a CSV, filter, summarise,
  draft a query with the mock model, edit a cell, delete and restore a row,
  export.
- Screens reviewed by a first-time-user reader, per the UI design skill.
- What was not run is reported as not run.

### How the integrated check went

- **`main` is merged in** (256 commits). Tables and the Family interface
  both register sections, so the section gate, `useSectionFeatures`, the
  surface registry, the locale catalogues and the native shell's section
  list carry both. A family shows its own sections; Tables is a work
  section.
- **The admin's start-up script.** With `main` merged the entry was 6.5 kB
  over its budget, 31 kB of it Tables: the conversation feed imported the
  table card statically, and the card brought the Tables hooks and every
  wire schema with it. The feed now loads the card for a message that
  carries one (`card/carries-table-card.ts` decides), the realtime hint and
  the card's pointer are `team-data/pointers.ts`, and `admin/vite.config.ts`
  marks the other Tables schemas free of side effects. Tables adds under
  6 kB to the entry and the budgets are unchanged. The rule to keep: nothing
  outside the section statically imports a file under
  `components/features/tables/` except `card/carries-table-card.ts` and
  `useTablesEnabled.ts`, and no schema outside `team-data/` imports a
  `team-data` module other than `pointers.ts`.
- **In a browser, on Maxis:** the fixture journey passes at 1280 and 390 px,
  and the real journey (`run-real.mjs`: a real API, worker, Postgres and the
  mock model) passes from the first-time screen to the export.
- **A first-time-user reader** went through all 117 pictures. Fourteen
  findings were fixed (the polish tranche above). Left as designed: the
  shared not-found page for a switched-off section and a missing table, and
  "You can't open this table." without a reason, because a reason would say
  whether the table exists.
- **Not run:** a real agent run with a model; Ask a question against a real
  model; the heading-row parameter, an import from a Documents page and an
  export through a live run or a paired program; the dark theme; the
  local-only `test:ui` suite; `/docs/tables` in a browser; a UOA-bound
  organisation; a native app build (the native shell's section list gained
  `tables`, and no app was built or installed).
