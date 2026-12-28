# Tables

The focused checks for Tables and team databases
([the standard](../../standards/team-tables.md)). Run each package's tests
through Turbo, never `tsx --test` alone, so the package's own test glob and
build order apply.

## Database-backed suites

Export `DATABASE_URL` for every run below. Unset, each Postgres-backed test
skips and the run is green with no database coverage. These tests create real
team databases, so the role in `DATABASE_URL` must be allowed to create roles
and databases (`CREATEROLE` and `CREATEDB`, or a superuser such as the local
compose `nessie` role). Each test makes its own team ids and drops the
databases and roles it created. Use a throwaway or isolated migrated database,
not one another worktree is using.

```sh
DATABASE_URL=… pnpm exec turbo run test --filter=@nessie/team-data --concurrency=1
DATABASE_URL=… pnpm exec turbo run test --filter=@nessie/api --concurrency=1
DATABASE_URL=… pnpm exec turbo run test --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test --filter=@nessie/runtime --filter=@nessie/schemas --filter=@nessie/config
```

What each covers:

| Package | Files | Covers |
| --- | --- | --- |
| `@nessie/team-data` | `packages/team-data/test/*.test.ts` | Names and settings; creation once under ten concurrent calls, retry, adoption, drop; a team database closed to every other login; the main database untouched (`main-database-access-db.test.ts`); read-only queries; the connection cap; tables, columns, type changes, quotas; every row write mode, `ifVersion`, `expectedCount`, idempotency; the validator, the compiler and its hostile-string cases, queries against a real database; views; history, the bin and the purge; import preview, start, resume and skipped rows; export round trips; each tool against a real database |
| `@nessie/api` | `api/test/tables-*.test.ts`, `api/test/mcp-table-tools.test.ts`, `api/test/team-database-secret-rotation.test.ts` | Every route's answers and refusal statuses; another team's table not found; project access; the bin; the off switch; `table.changed`; the plain-language draft with a fake model; import and export routes; the MCP mirrors' titles, effects and scopes; key rotation of team database passwords |
| `@nessie/worker` | `worker/src/run/pa-tools/table-tools.test.ts` (unit), `worker/test/db/table-tools.test.ts` (database) | The disclosure checks on reads and writes, the run's viewer, the wakes that hold no table tools, the tools against a real team database |
| `@nessie/runtime` | `packages/runtime/test/builtin-table-tools.test.ts` | The builtin definitions: category, which tools are safe, summaries and parameters |
| `@nessie/schemas` | `packages/schemas/src/__tests__/team-data*.test.ts` | The wire shapes, row ids in refusals, tool arguments, import and export shapes |
| `@nessie/config` | `packages/config/test/team-data-config.test.ts` | The settings parser and its refusals |

## Admin unit tests

The admin's ordinary `test` command is unit-only and runs the Tables files
under `admin/test/tables-*.test.ts` (cards, grid cells, columns and keys,
queries, history, navigation, the query builder, sentence and code editor,
live changes, refusals, import and export):

```sh
pnpm exec turbo run test --filter=@nessie/admin
```

## Browser journey (local only)

`pnpm --filter @nessie/admin test:e2e:tables` runs `admin/e2e/tables/run.mjs`
headless over mock data (`admin/e2e/tables/fixture.tsx` and its `mock-*.ts`
files). It draws every state of every Tables screen at 1280 and 390 px and
fails when a screen's key words are missing or the page logs an error: the
list's four states and its help rail, a project's Tables (only its tables,
and its empty state with Create your first table), New table, Table settings, Recently
deleted, the table page, the grid, the Filter, Sort, Columns and Summarise
popovers, Ask a question and live changes. It then clicks through the
journeys a person makes: the bar, Save as a view, a full table and Ask a
question (`admin/e2e/tables/run-query.mjs`), and import, export, history and
the conversation card (`admin/e2e/tables/run-transfer.mjs`).

On desktop, `run-new-rows.mjs` also opens Filter from the first row's Name
editor with a click that sends no pointer press. Focus must enter the filter
controls and the edit must produce one update before a condition can hide the
row. The real journey below checks a normal pointer click and a reload.

At both widths `run-list-recovery.mjs` refuses the initial Tables and
Recently deleted reads together and separately. Retry must repeat only
failed reads, preserve the project's filter and reveal the recovered rows
without a create, restore or delete request. To repeat by hand use
`?recover=both`, `?recover=list&project=events`, `?recover=bin` and
`?recover=bin&page=deleted&admin=1` on the Tables fixture.
After the bin retry, restore **Old leads** once and return to Tables. Check
that it appears once, the empty bin link is gone and opening the restored
table reads its 640 rows under the original ID. Expect one restore and one
records query for `old_leads` in this synthetic journey.

At `?list=failed&project=public&create=refused`, Try again opens New table
with Public sector selected. Refusing the submission keeps the name. Cancel
and Try again must open a blank form without replaying the cancelled request.

At `?page=row&recover=table` and `?page=row&recover=row`, retry only the
failed detail or single-row read and return to Hollowmere in row r-1.
On Venues, open **To research**, search for a missing venue, then choose
**Clear the filter**. Selecting the current tab again keeps all 4,340 rows.
Switch to **Hollowmere only** (1,085 rows), then back to **To research**
(3,255 rows, one filter, no unsaved changes). Repeat from **All rows** with
a search. Wait for **All rows** to be selected and show 4,340 rows before
typing. Check zero matches and a search request without the previous filter.
No query on the next tab may carry that search. The desktop and phone cases
in `run-query.mjs` check both round trips and exclude view writes.

For `journey-edit-view`, open **To research** at `?page=table&recover=view`,
sort and search for “Gull”. **Update with what is showing** fails once.
Check that **Rename** opens without that error, Cancel discards a new name
and a successful rename keeps the search and sort. Set a Capacity total
and retry the update. Check all four PATCH bodies and reopen the tab.
Once selected, it must show the saved search “Gull” and 543 matching rows.
Simulate a colleague removing it during a delete confirmation. The next
view must open without a confirmation or a DELETE request.

In `journey-copy-view` and `journey-phone-query`, open a saved view from
a project's Tables and choose **More** → **Copy link**. The simulated
clipboard refuses once and accepts on the next visit. Check each toast and
the exact team table URL with only the saved view ID. The project route
stays open and no view is written. On iOS and Android, repeat on a test
team whose address has a path prefix. Reopen the link and check the team,
table and saved view. Also verify a document and a folder link on that team.

At `?page=table&history=retry&open=More&then=History`, retry the initial
read, show earlier entries and retry that page. The first two entries stay
visible and the same cursor fetches the three remaining entries once.

On Venues, change the first Name, scroll until the input leaves the grid,
then click **Filter**. Search the Name column for the new value. The row
must match and have one versioned update. Repeat by activating **Hollowmere
only** without moving focus first. With an invalid Capacity, both controls
must keep the draft and return focus to the field until you correct it or
press Escape. `run-live-edits.mjs` checks these paths in `journey-grid`.

Delay the **Add row** response and edit the first venue before it arrives.
In `journey-grid`, type in Name. In `journey-phone`, open that venue and
type in Town. Release the insert. Check the same field still has focus and
the draft, and that saving writes to the original venue exactly once.

At `?page=import&into=1&recover=table`, retry the destination read and
check that the file chooser appears. Try `?page=import&into=1&resume=retry&upload=1`
for the progress read and `?page=import&into=1&resume=done&recover=table&upload=1&run=skipped`
for the final table name. Both must show the original counts and Venues.
Retry keeps the same address and sends no upload, preview or import request.
On iOS and Android, open import links with an unavailable destination or
import ID, restore connectivity, then retry in the sheet and check the same counts.

At `?page=import&previewRetry=first`, choose Event planning and Venue list.csv
twice. The second selection must preview the same document and show 4,340 rows.
At `?page=import&upload=1&file=workbook&headings=no&previewRetry=sheet`,
choose Notes, then Retry. Check that Notes and the heading setting survive.
Repeat with a switch to Venue list.csv instead of Retry. Only the heading
setting should carry over. Check the preview bodies and zero uploads or starts.
Repeat the sheet failure and switch on iOS and Android with a temporary
preview failure and a different file in Documents.

In both import modes, switch the first row between headings and data with
a delayed preview. The review must return with the correct row count,
including on Android. For a new table, choose Include none and press Import.
Check the instruction to choose a column and zero starts. Include all clears
the warning. Hold the start response and verify that the headings switch is
locked through setup retries. Release it and check that the reviewed mapping
reaches progress once. On a refused start, confirm the switch works again.

On iOS and Android, try **Choose from Documents** with more than 100 spaces.
Refuse a later spaces page, retry, then choose a space on that page. Fail
its file read and retry it without fetching the spaces again. Switch A → B → A
with delayed reads. Deliver the first A and a B error last. Only the second
A's files should appear, with no alert. Close and reopen while loading and
check that late results stay out. A folder or text page named Venues.csv
must never appear. A space with no supported files shows an empty state.
The directory cases in `mobile/test/tables-native/import-directory.swift`
and `TableImportDirectoryTest.kt` cover request order, retry and file kinds.

Repeat on both native apps from **Tables → Import** and an existing table's
**Import rows**. Hold the preview of a workbook after choosing a worksheet.
Dismiss the sheet, reopen it and preview a different CSV. Release the old
workbook preview after the CSV columns appear. The CSV name, source, columns
and destination must remain unchanged. Repeat with a refused preview and a
delayed upload. There must be no old error or busy indicator in the new
sheet. Tap two worksheets in rapid succession in a fresh import. Only the
first selection should request a preview and its name must match the source
submitted with the mapping. Dismissing a preview must never start an import.

- It starts the admin's Vite dev server, or reuses one already on the admin
  port; set a free `NAV_E2E_ADMIN_PORT` to keep it off another worktree's.
- A built preview (`NAV_E2E_ADMIN_MODE=preview`) needs
  `NESSIE_TABLES_E2E_FIXTURE=1` at build time; ordinary bundles leave the
  fixture out.
- Pictures go to `TABLES_SHOTS_DIR`, by default `~/.nessie/testing/tables`,
  outside the checkout. `TABLES_THEME=midnight` takes every picture in that
  theme (the dark one a dark system setting picks), to check the sheet stays
  white while the page, menus and dialogs go dark.
- Every screen and journey runs even when an earlier one fails; the run
  ends with the list of failures, and each failure leaves
  `<name>-failed.png` beside the pictures.
- It uses no API and no model. It does not prove a real database, a real
  import or a real model draft: the real journey below does.

## Real journey (local only)

`pnpm --filter @nessie/admin test:e2e:tables:real` runs
`admin/e2e/tables/run-real.mjs` against this checkout's own API (with its
embedded worker, so build the worker first: the import job runs there), the
admin and `@nessie/mock-llm`, which drafts the "Ask a question" query. One
person signs in on a fresh database and makes the team's first table, which
creates the team database. They add the first row, type a name and click
Filter without pressing Enter. The check requires an accepted update, no
results for a different name, a match for the saved name and the same value
after reload. They then import a 300-row CSV and a 40-row CSV with no
heading row (its first row must be in the table), filter and summarise the
rows, ask a question and run the draft. They edit a cell, delete a row,
restore it from History, export the table as CSV (301 lines) and read History.

- `DATABASE_URL` names a fresh migrated database the run may own (`prisma
  migrate deploy` makes it). Its role must create databases and roles,
  because team databases are made on the same server. The run refuses a
  database that already has a person.
- Set free `NAV_E2E_API_PORT`, `NAV_E2E_ADMIN_PORT` and
  `TABLES_REAL_MOCK_PORT`; the run never adopts a server it did not start,
  and it stops what it started.
- It writes `real-created.json` beside its pictures: the main database and
  each team database and role it made. Drop exactly those, by name, when it
  is done; never by pattern.

It does not run in CI.

## Real model (local only)

`admin/e2e/tables/run-agent-real.mjs` runs the Personal Assistant with the
table tools against a real OpenAI-compatible model (`TABLES_MODEL_BASE_URL`,
`TABLES_MODEL`), through this checkout's API and embedded worker, on a fresh
migrated `DATABASE_URL` as above. In one conversation the assistant makes a
table of five stalls and counts the paid ones with `table_query`; the person
then asks the table "Which stalls have not paid yet?" and runs the model's
draft; then the assistant exports the table and deletes it. It checks what the
tools did (the tool calls, the rows, Recently deleted), never the reply's
words, and writes the tool calls and the databases it made to
`agent-real.json`. Drop those databases by name afterwards.

This journey does not run in CI, like every browser suite
([testing standard](../../standards/testing.md)). Run it locally when the
Tables interface changes.
