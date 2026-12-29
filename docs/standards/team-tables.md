# Tables: a database per team

**Scope:** Per-team Postgres tables (`ntd_<32hex>`), Docs › Tables UI, mobile grid/list, `table_*`/`nessie_table_*`, query compiler, transfer, purge.
**Gate:** [Tables focused gates](../testing/focused-gates/tables.md)

|Part|Location|
|---|---|
|Schemas/limits/ids|`packages/schemas/src/team-data.ts`, `packages/schemas/src/team-data/`|
|Config|`packages/config/src/team-data-config.ts`|
|Core|`@nessie/team-data` (`packages/team-data/src/`)|
|Placement|Prisma `TeamDatabase` (`team_databases`), migration `20261117210000_team_databases`|
|API|`api/src/routes/tables/**`, `api/src/services/tables/**`|
|Tools/MCP|`packages/runtime/src/builtin-table-tools.ts`, `worker/src/run/pa-tools/table-*.ts`, `worker/src/run/table-tool-dispatch.ts`, `api/src/mcp/tools/tables.ts`|
|UI|`admin/src/components/features/tables/**`, `admin/src/navigation/tables-surfaces.ts`, `admin/src/components/features/knowledge/finder/**`|

## Where people find tables

- No rail section; lives in Docs. Team: `/knowledge-base/tables` (`FinderRootColumn`, `buildDocumentsTreeModel`); **New → Table** (`new-file-types.ts`, folder menu; not stored in folder).
- Project: `/projects/:projectId/docs/tables` (`TablesHome`, client-filtered inside `tableAccess`; creates/imports set `initialProjectId`).
- `useTablesPaths` preserves project URL; copied links/cards use team URL `tablePagePath`; Recently deleted = team-wide. Every screen passes `onBack`.
- Tests: `admin/test/tables-navigation.test.ts`, `admin/test/finder-menu.test.ts`.

## Editing in the grid

- `admin/src/components/features/tables/grid/`: `useOptimisticCells` overlays edits (`cell-overlay.ts`) until row version matches or save fails (conflict shows server value + **Use mine**).
- A grid edit follows the row and column IDs through a refresh. The web and native row editors retain the version each changed field started on. A refresh that already contains the typed value needs no write. Leaving an unchanged field alone never reverts somebody else's update.
- Only accepted writes advance the version used by queued changes. A conflict offers **Use mine** against the returned version. It gives no other pending write permission to overwrite that version.
- On refresh, follow a selected block only if every row and column ID stays together in the original order. Clear the selection if the block splits or loses cells. Native paste checks the selection again after fetching rows.
- `useRowWrites` serializes writes tracking accepted versions; `useWriteTableRows(tableId, { refresh: false })` triggers single `refreshAfterRowWrites` on drain. Mutation key `tableKeys.write(tableId)` defers inbound `table.changed` in-flight & ignores own `seq`.
- Refusal reopens the cell with the typed value (toast if editing elsewhere). The reason flows below the full-height field so the user can click and correct it, even after repeated errors. Yes/No cells always render a centered checkbox (empty = No/unset).
- In the web row editor, pending saves use the same overlay as the grid. A rejected text entry stays in its field for correction. A later edit takes precedence over an earlier save's response. Presses inside the grid editor leave focus with its control.
- Tests include `admin/test/tables-grid-overlay.test.ts`, `admin/test/tables-grid-cells.test.ts`, `admin/e2e/tables/run-live-edits.mjs`, `mobile/test/tables-native/grid.swift` and `TableGridLogicTest.kt`.

### In the iPad, iPhone and Android apps

- Width ≥ `NessieSize.readableWidth`: `NessieSheetGrid` (shared w/ spreadsheets); narrower/phones: record list + **Show as a table**.
- Shared Swift/Kotlin names: `TableGridModel`, `TableRowWrites`, `TableCellOverlay`. Widths persist in saved view `layout.widths` (per-device for All rows). Header menu **Move left**/**Move right**, **Edit column** (web drags/renames inline). Paste past end appends rows (web truncates). Leaving saves open cell (invalid discarded).
- Tests: `mobile/test/tables-native/grid.swift`, `TableGridLogicTest.kt`.

## One database per team, made on first use

- DB & login role = `ntd_<32 hex teamId>` (`placement/names.ts`).
- **Only** `catalog/tables.ts` (create table) & `transfer/start.ts` (start import) call `ensureTeamDatabase` (`placement/ensure.ts`). Reads, `getTeamDatabaseStatus`, import preview never create (missing → `database: "none"`, empty list).
- Idempotent: existing role gets fresh password; existing DB adopted (duplicate-DB = ok; survives main-DB PITR). Session advisory lock (`placement/admin.ts`): >20s wait → `409 database_being_created` (`Retry-After: 2`). Failed row logs `failureCode` (`permission`|`server_unreachable`|`capacity`|`unknown`), retried ≤1/30s.
- Tests: `packages/team-data/test/team-databases-db.test.ts`, `packages/team-data/test/tables-columns-db.test.ts`, `packages/team-data/test/transfer-import-db.test.ts`, `api/test/tables-transfer-routes-db.test.ts`, `api/test/tables-routes-db.test.ts`.

## Every connection goes through the placement record

- Sole path: `teamId` → `TeamDatabase` → `serverKey` → server list → connection.
- Config: `NESSIE_TEAM_DATA_SERVERS` (unset = `primary` at main host/`postgres`), `NESSIE_TEAM_DATA_NEW_ON`, `NESSIE_TEAM_DATA_POOL_MAX` ([configuration](../deployment/configuration.md#team-databases-tables), [timing](../deployment/request-timing.md#connection-pool-size)).
- `createTeamDataConnections` (`connections/create.ts`): stateless, 1/process, closed on drain. Process pool (`connections/pool.ts`): 10s wait → `busy`; 30s idle/team (idle evicted first).
- States: `provisioning` → `database_being_created`; `failed`/`archived` → `database_unavailable`; `moving` → reads ok, writes `database_moving`.
- Tests: `packages/team-data/test/names-and-settings.test.ts`, `packages/team-data/test/team-databases-db.test.ts`.

## Creating a team database changes nothing anywhere else

- **Never** `REVOKE`/`GRANT` on main DB or any other DB (leave pre-PG15 `public` alone). `ensureDatabase` runs `REVOKE CONNECT ON DATABASE … FROM PUBLIC` solely on the *new* team DB. Team role owns nothing in main DB; sessions cannot switch DB.
- Tests: `packages/team-data/test/main-database-access-db.test.ts`, `packages/team-data/test/team-databases-db.test.ts`.

## The role's password is sealed and rotated

- Sealed w/ key ring purpose `team-data.role` (`TEAM_DATABASE_ROLE_SECRET_PURPOSE`) in `TeamDatabase.roleSecret` (never logged); `CONNECTION LIMIT 8`.
- `rotateTeamDatabaseSecrets` (`api/src/services/team-database-secret-rotation.ts`) runs inside `rotateDurableAtRestSecrets` ([rotation](../deployment/configuration.md#at-rest-encryption-rotation)). Test: `api/test/team-database-secret-rotation.test.ts`.

## The bookkeeping is inside the team database

- Schema `td`: `td.meta`, `td.tables`, `td.columns`, `td.views`, `td.changes`, `td.idempotency`, `td.imports`, physical `td.t_<hex>` / `c_<hex>`. Main DB keeps no copy.
- `ALTER TABLE … ADD COLUMN` + `td.columns` insert share 1 tx. Physical names never change (renames edit bookkeeping; views track col IDs, returning `dropped` if removed).

## Format migrations are additive and applied on open

- Immutable numbered steps (`packages/team-data/src/format/migrations.ts`), applied lazily by `applyTeamDataFormat` (`format/apply.ts`) under tx advisory lock.
- Additive only (overlapping builds). Raise `td.meta.min_reader_version` only if older builds truly break (older returns `database_unavailable`, writes nothing).

## Who may read and edit a table

Sole gate: `tableAccess` (`packages/team-data/src/access.ts`). Read = write. Unreadable/other-team → hidden from lists, `404 not_available` ([team model](team-model.md#the-team-is-the-data-boundary)).

|Scope / Actor|Rule|
|---|---|
|Team (`projectId` null)|All team members|
|Project|`projectContentReadLevel(...) === 'full'` (public = team; protected = members + org owners/admins)|
|Widen project → team|Person only (Table settings) w/ `canModifyProject` (passed into `resolveTableViewerForUser` avoiding `@nessie/team-admin` cycle); agents cannot widen (narrowing = normal edit)|
|Empty bin (`POST /api/v1/tables/bin/empty`)|`requireOrgAdmin` (sole irreversible act)|
|Agent (`worker/src/run/pa-tools/table-viewer.ts`)|Live person = person's access in run team; unattended = team + room's project. Recorded as agent + run. Category `tables` (withheld from customer/visitor/untrusted wakes)|

In the web picker, **Only one project** asks for a project. Opening that choice sends no update. New tables and imports need a project selection before submission. Table settings saves the selected project immediately. A project supplied by the route remains selected when the form opens.

Tests: `packages/team-data/test/history-access-db.test.ts`, `api/test/tables-routes-db.test.ts`, `worker/src/run/pa-tools/table-tools.test.ts`.

## A read stamps the table's audience; a write is a publication to it

- `worker/src/run/pa-tools/table-disclosure.ts` feeds `ConsumedSourceSink` ([disclosure-boundaries.md](disclosure-boundaries.md)): team stamps `team:<teamId>` (like `clients_outbox_read`), project stamps `project:<projectId>`. Reads = `table_list`, `table_describe`, `table_query`, `table_export`, row-returning writes, filter `inTable` lookups.
- Writes gated pre-mutation by `assertTableWriteShareable` ([requester authority](disclosure-boundaries/requester-authority.md)): sink + call-read sources (filter tables, import file) must fit table audience (`teamAudienceBeyondTeamReadable`) or live requester must read all (private room via import requires requester incl. PA; PA DM stays owner's; unattended = audience-owned only). Refusal uses `teamAudienceRefusal`; audited `disclosure.write_release`.
- Tests: `worker/src/run/pa-tools/table-tools.test.ts`, `table-import-source.test.ts`, `worker/test/db/requester-authority-team-surfaces.test.ts`, `packages/team-data/test/tools-db.test.ts`.

## No SQL reaches a team database

- Closed doc (`records`|`aggregate`), `validateQuery` → pure `compileQuery(query, catalog) → { text, values }` (`packages/team-data/src/query/`); raw SQL forbidden.
- Physical identifiers quoted by `quoteIdent` (`identifiers.ts`, rejects non-physical). Bound params (`contains`/`startsWith` literal). Unknown field → JSON pointer + valid keys.
- Limits: 64 predicate nodes, depth 2 below root, 16 items/group, 100 `in` values, 32 KiB doc. Signed keyset cursor (`query/cursor.ts`) bound to exact query. Draft helper (`api/src/services/tables/query-draft.ts`) passes schema/grammar only (never rows).
- Tests: `packages/team-data/test/query-validate.test.ts`, `packages/team-data/test/query-compile.test.ts`, `packages/team-data/test/names-and-settings.test.ts`, `api/test/tables-query-draft.test.ts`.

## A query never writes

- `withTeamDatabase(teamId, "read", …)`: `BEGIN TRANSACTION READ ONLY` + `SET LOCAL statement_timeout` 10s (`connections/create.ts`); timeout → `422 query_too_slow`. Writes use `mode: "write"`. DB defaults: `statement_timeout = 15s`, `idle_in_transaction_session_timeout = 30s`. Test: `packages/team-data/test/team-databases-db.test.ts`.

## Limits

Refusals = `422` (limit + remedy). `TABLE_FIXED_LIMITS` in `packages/schemas/src/team-data/limits.ts`. No secondary indexes (row cap bounds scans).

|Limit|Default|Setting|
|---|---|---|
|Tables/team|200|`NESSIE_TEAM_DATA_MAX_TABLES`|
|Columns/table|300 (max 1,600)|`NESSIE_TEAM_DATA_MAX_COLUMNS`|
|Rows/table|250,000|`NESSIE_TEAM_DATA_MAX_ROWS`|
|DB size|2 GiB (`pg_database_size` ≤5m on write, `connections/size.ts`; deletes/restores bypass)|`NESSIE_TEAM_DATA_MAX_BYTES`|
|Cell text / rows per write|32 KiB / 500|`TABLE_FIXED_LIMITS`|
|`updateWhere`/`deleteWhere` / query timeout|50,000 rows / 10 s|`TABLE_FIXED_LIMITS`|
|Agent cap (`nessie_table_query`: ≤1,000 rows)|200 rows, 5,000 cells|`TABLE_FIXED_LIMITS`|

Tests: `packages/team-data/test/tables-columns-db.test.ts`, `packages/team-data/test/rows-db.test.ts`, `packages/team-data/test/transfer-import-db.test.ts`.

## Undo and history

- 30d soft deletes (collision suffix `seats_2`): rows `_deleted_at`, columns `removed_at` (physical kept), tables `deleted_at`.
- Delete and Restore by ID can refuse individual rows in a successful response. Undo targets only IDs this delete accepted. On partial recovery, show the restored count and the reason a row was refused. Reserve the History success message for full recovery.
- `updateWhere`/`deleteWhere` require `expectedCount` (mismatch returns real count). `update` `ifVersion` conflict returns current row + editor. `idempotencyKey` dedupes 24h per actor.
- Data writes append `td.changes` in same tx (`user:<id>`/`agent:<id>`/`system` + run); view edits log nothing.
- Hourly `team-data.purge` (`worker/src/control/team-data-purge-sweep.ts`, sweep lock): ≤1/20h/team DB, purges >30d deleted + >24h idempotency.
- Post-commit emits content-free `table.changed` `{ tableId, seq }` on team scope.
- Tests: `packages/team-data/test/rows-db.test.ts`, `packages/team-data/test/rows-filter-db.test.ts`, `packages/team-data/test/tables-columns-db.test.ts`, `packages/team-data/test/history-access-db.test.ts`, `api/test/tables-rows-routes-db.test.ts`, `api/test/tables-changed-compat.test.ts`.

## The off switch

- `NESSIE_TEAM_DATA=off`: `GET /api/auth/me` returns `features.tables: false`; UI hides doorways (`useTablesEnabled`, not-found page); `/api/v1/tables` returns `not_available` pre-DB; `table_*` withheld (`resolveWithheldRunToolIds`), `nessie_table_*` hidden (direct call: `"Tables are not available on this deployment."`); purge sweep off.
- Tests: `api/test/tables-routes-db.test.ts`, `api/test/tables-routes-refusals.test.ts`, `worker/src/run/pa-tools/table-tools.test.ts`, `api/test/mcp-table-tools.test.ts`.

## Import and export

- `POST /api/v1/tables/imports/preview`: header + sample only, stores/creates nothing.
- `firstRowIsHeadings` (default `true`, beside `sheet` in source, saved in `td.imports.source`; `false` treats row 1 as data, proposes `Column 1…`).
- Start re-reads headings (rejects unknown mapping), creates DB if needed, writes `td.imports`, queues `team-data.import` (500 rows/tx, `rows_done` resume, ≤1,000 skipped row errors). Hardened CSV/Excel parsing stays in caller (`@nessie/knowledge`); Docs spreadsheets use last saved version.
- `exportTable`: streamed cursor → CSV/Excel via `FileService` (decimals as numbers, dates as dates). `table_import`/`table_export` reuse same functions w/ actor on job.
- Offer **The rows showing** for a sort or hidden column even when every row matches. Send the view's order and visible columns. **The whole table** sends no query. A selected set or an answer still takes priority when opening Export from that action.
- Capture the query when Export opens, including the latest text in the search field. A delayed row read or a change to the saved view must never substitute a different query. Show a count only from a matching result.
- **Export selected** keeps the visible columns and sort order. Include every ticked ID in groups of up to 100, nesting groups within the query limits. If the selection exceeds the 64-node or 32 KiB limit, disable that choice's download and explain how to narrow the selection. Never send a partial set or substitute a whole-table request.
- Tests: `packages/team-data/test/transfer-preview.test.ts`, `packages/team-data/test/transfer-import-db.test.ts`, `packages/team-data/test/transfer-export-db.test.ts`, `api/test/tables-transfer-routes-db.test.ts`.

## Deleting and moving a team database

- Teams archive only ([team archives](../testing/team-archives.md)). `dropTeamDatabase` (`placement/drop.ts`, idempotent) = test-only / reserved for permanent deletion. Move-to-server unbuilt (`moving` honoured).

## Backup

- Physical Postgres base backup / volume snapshot includes all team DBs; logical dump of main DB alone does not ([operations](../deployment/operations.md#team-databases)).

## The sheet

- **Add row** inserts one empty row, even if the current search has no matches. Focus the first visible cell without toggling a Yes/No value. Space or a click sets the checkbox. Keep the local row in the same position as more pages load. When the query supplies that row, use its saved position and keep the active editor in view. After deletion, only a restore can bring it back.
- Changing the filter or search clears both ticked rows and **Select every row showing**. Disable the gutter while the grid still shows the previous results. A matching row count alone cannot identify a selection for Delete or Export.
- On iOS and Android a pending deletion belongs to the view, query, selection and count shown when it opened. Dismiss the confirmation if that target changes. A pending search, cached preview or failed read cannot supply a delete target. Never switch from selected IDs to a filter when ticks clear.
- A view's ID, saved query and hidden columns determine when to replace a local draft. Renaming the view, resizing columns and updating the footer leave the draft alone. A search by itself does not offer **Save as a view**. An explicit save or **Update with what is showing** includes the search and stores column visibility in the layout.
- The focused grid owns cell shortcuts and clipboard operations. Its nested controls handle their own keys, including editing or pasting a column name while a cell stays selected.
- Grid + summary use `data-theme="daylight"` (white across themes; page keeps theme) + `--sheet-*` on `.table-sheet` (`admin/src/styles.css`). Portals keep app theme; phone row list/page & native mobile grid follow app theme.

## Verification

- See [the Tables gates](../testing/focused-gates/tables.md).
