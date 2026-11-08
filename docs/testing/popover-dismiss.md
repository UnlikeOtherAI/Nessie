# Popover outside press

Run `pnpm exec turbo run test:ui:popover-dismiss --filter=@nessie/admin --concurrency=2`
with `DATABASE_URL` exported (the selected UI checks make no database calls).
Run `pnpm --filter @nessie/admin test:e2e:popover-dismiss` locally and headless for
mouse and touch dismissal, second-press activation, anchors, nested menus,
higher dialogs, the production TabBar, dialog-owned menus and ContextMenu.
Use an unused `NESSIE_ADMIN_PORT`; the suite refuses to reuse another server.
`POPOVER_EVIDENCE_DIR` names an external screenshot directory. No layout or
copy changes are expected. The Help/Chat rail keeps its existing behavior.


The runner enables `NESSIE_POPOVER_DISMISS_E2E_FIXTURE=1` for its source-only Vite
entry. Ordinary bundles omit the fixture. Search and history use production
controls over a signed-out HTTP fixture; no API server or database is needed.
