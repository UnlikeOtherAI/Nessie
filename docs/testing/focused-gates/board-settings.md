# Board settings and connected sources checks

Back to [focused gates](../focused-gates.md).

- Board column handles and connected-source-only mapping: run local headless
  `pnpm --filter @nessie/admin test:e2e:board-columns` with an external
  `BOARD_COLUMNS_EVIDENCE` directory. The real board settings journey covers
  desktop and phone, pointer/touch and keyboard moves, cancellation, saved
  order after reload, failed-save recovery, adding and renaming columns, and
  mapping scoped to this board. Check the name fields with blank and oversized
  input, a pause while focused, Enter, a refusal and Retry, an undo during a
  delayed rename and a newer edit after a delayed refusal. Verify the name on
  reload. On iOS and Android, try a blank rename, 120/121 units for a board
  and 80/81 for both a new and an existing column, then Save a correction and
  reopen. Android's `BoardNameRuleTest` covers the UTF-16 boundaries.
  The browser journey also checks type drag/reload and the pencil
  Edit action, cancellation, failed rename with draft retention and Save retry.
  The local-only `test:ui:board-settings` Turbo task on `@nessie/admin` covers
  type-row permissions, Edit and shared handles; it never runs in CI.
  The ordinary admin unit gate also checks that the handle uses the icon
  registry's three-bar `reorder` mark.
  `BOARD_COLUMNS_CAPTURE=1` enables the bounded PR screenshots; normal runs
  write no images. Types captures show one row editing and the other rows
  normally, so the same frame covers Edit and the shared handles.
  `BOARD_COLUMNS_PHASE=before` captures the
  base revision with the same demo data and viewports. Its Vite config scans
  the app entry and permits shared installed dependencies for that base worktree.
  `NAV_E2E_ADMIN_MODE=preview` exercises an already-built admin bundle instead.
  The database order
  regression runs in `test:checklists` on `@nessie/team-admin` through Turbo
  with an isolated migrated `DATABASE_URL`; it checks both move directions,
  stable stages, sibling isolation and duplicate-position repair.

- Board placement and default-switch concurrency: `pnpm exec turbo run test:checklists --filter=@nessie/team-admin --concurrency=2` with an isolated migrated `DATABASE_URL`; the race waits for the actual PostgreSQL lock queue. Board creation, settings and project navigation: `pnpm exec turbo run test:boards-only --filter=@nessie/admin --concurrency=2`. The local headless `pnpm --filter @nessie/admin test:e2e:boards-only` journey checks desktop and phone creation, empty-name validation, failed-create retry and persisted rename against HTTP fixtures. Set `BOARDS_EVIDENCE` outside the worktree for screenshots. Database migration and API integration remain separate checks.

## Creating a ticket

Run `pnpm --filter @nessie/admin test:e2e:task-dialog --images-only` for
image input on a new project ticket. The browser pastes an image from its
clipboard, selects a second image through the file chooser, and checks the
upload requests, the inline previews, and the attachment IDs in the create
request. Both uploads are held while the test checks that Create waits.

The one input schema of the verb, its doors and its checks:
[the ticket create sweep](../../plans/2026-12-09-nessie-ontology/step5-verb-ticket-create.md).
Each file runs in its package's `test`; the API and worker files need an
isolated migrated `DATABASE_URL`, and skip those checks without one.

- The schema itself, with no database: `pnpm --filter @nessie/schemas test`
  runs `src/__tests__/task-create.test.ts`. It holds the fields, the alias
  table (`parentTicketId` and `parentTaskId` parse to one command input), the
  declared differences between doors, and the saved-argument bank
  (`src/__tests__/fixtures/ticket-create.saved-arguments.json`): every shape
  the four hand-written schemas took at `d19577363a` still parses through its
  door, and each difference from what that door did before is explained in the
  fixture or the test fails.
- The doors against the schema: `api/test/ticket-create-parity.test.ts` in
  `pnpm exec turbo run test --filter=@nessie/api` (the `work-boards`
  component, and part of `test:ticket-grouping`). Without a database it checks
  that every argument is on every door or on one that says why not, that each
  door's words name only arguments it offers, that each door's offered schema is
  the one schema converted, and that no hand-written schema has returned. With
  one it checks that the route and MCP make the same ticket, `TaskEvent` and
  announcement from one argument, and that each refuses before it reads a
  board the caller may not reach, the same way whether that board exists, is
  hidden or is missing.
- The Personal Assistant's handler: `worker/test/db/ticket-create-verb.test.ts`
  in `pnpm --filter @nessie/worker test:db` (the `db-boards` component). Every
  argument reaches the row through `ticket_create`, including the ones the
  handler used to drop; an invalid one is refused and makes no ticket; and who
  is asking and their project are settled before the board is read.
- The MCP section skills that read these schemas: `api/test/mcp-skills.test.ts`.

## Connected sources

Board connected sources: see [board source settings](../board-source-settings.md) for the board-scoped connection journey and GitHub token authentication gates.
