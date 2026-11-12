# Board settings and connected sources checks

Back to [focused gates](../focused-gates.md).

- Board column handles and connected-source-only mapping: run local headless
  `pnpm --filter @nessie/admin test:e2e:board-columns` with an external
  `BOARD_COLUMNS_EVIDENCE` directory. The real board settings journey covers
  desktop and phone, pointer/touch and keyboard moves, cancellation, saved
  order after reload, failed-save recovery, adding and renaming columns, and
  mapping scoped to this board. It also checks type drag/reload and the pencil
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

## Connected sources

Board connected sources: see [board source settings](../board-source-settings.md) for the board-scoped connection journey and GitHub token authentication gates.

Recipient admission, accepted provider edits, refresh races, paged webhooks and
atomic attachment use the [source reconciliation checks](../board-source-reconciliation.md).
