# 08 Tables, dashboards, workflow designer: gaps

Paths below are relative to the repo. `M` = `mobile/modules/nessie-chat`, `A` = `M/android/src/main/java/works/nessie/chat`.

## Addresses the tables refuse or claim wrongly (exact)
- Tables (`packages/screen-bar/src/projects.ts:78`, mirrored in `M/ios/Projects/ProjectsRoute.swift:189`): only the query keys `view`, `sort`, `page`, each once. Anything else is refused and the web page shows: `?into=` (import into a table), `?document=`, `?upload=`, `?sheet=`, `?headings=`, `?import=`, and any other key. Even the three allowed keys are not read: neither native tables screen uses `view`, `sort` or `page`.
- Dashboards (`projects.ts:79-80`): `dashboards` and `dashboard` allow no query at all.
- Claimed as native but the screen is wrong: `/knowledge-base/tables/import`, `/knowledge-base/tables/deleted`, `/projects/:p/docs/tables/import`, `/projects/:p/docs/tables/deleted`, `/.../tables/:id/rows/:rowId`, `/knowledge-base/views/:id`. See "Claimed routes".
- Not claimed (so web page shows): `/projects/:p/dashboards/:d/designer`, `/designer/replies/:id`, `/designer/tools/:id`, and `/channels/:c/threads/:t/dashboards/:d` (`chat-location.ts:8` only allows room, thread, replies).
- Admin (`packages/screen-bar/src/admin.ts`): `/admin/advanced/tools` accepts only `source,status,search,instance,deepWaterInstance` (line 166). `/admin/automations` accepts the keys in `native-admin-path.ts:41`. New workflow `/admin/automations/workflows/designer` is native only with `?schema=2` plus `view|ticket|run` (admin.ts:364), so the sequential designer for a new workflow is claimed natively only via the plain path.

## Gaps

### Table data is read with the wrong field names (everything on a table page)
- Web: `admin/src/components/features/tables/api-tables.ts`, `api-rows.ts`. Reached from Docs > Tables > a table.
- iOS: `M/ios/Projects/ProjectTablesPage.swift:150-160,128`. Reads `table["name"]`, `table["description"]` flat and `row["cells"]`. Android: `A/projects/ProjectDocsAndTables.kt:318-324,384`, same.
- API shape: `GET /api/v1/tables/:id` returns `{table, columns, views, access, limits}` (`packages/schemas/src/team-data/api.ts:119`), rows are `{id, version, values}` (`packages/schemas/src/team-data/rows.ts:100`). So the table title is blank on both and every cell is empty; the row falls back to its id. The same reading is correct in the chat Table card (`M/ios/NativeLiveCards.swift:196` reads `detail["table"]`).
- Kind: broken, not just missing (code path exists, shape mismatch). Confidence high from the schemas; I did not run the app.
- API: GET `/api/v1/tables/:id`, POST `/api/v1/tables/:id/query` (`api/src/routes/tables/rows.ts:35`).
- Size: S

### Editing a table: cells, rows, fields, bulk actions
- Web: `tables/grid/CellEditor.tsx`, `useRowWrites.ts`, `ColumnDialog.tsx`, `ColumnTypeFields.tsx` (11 field types), `GridBulkBar.tsx`, `GridColumnMenu.tsx`. Reached by opening any table.
- iOS: read-only list (`ProjectTablesPage.swift:48`). Android: read-only list (`ProjectDocsAndTables.kt:383`). Neither can add a row, edit a cell, add/edit/delete/reorder a field, or delete/restore rows. The Table card in a conversation and agents that fill tables send people here to correct data.
- Kind: missing
- API: POST `/tables/:id/rows`, POST `/tables/:id/columns`, `/columns/order`, PATCH/DELETE `/columns/:id`, `/columns/:id/restore`, `/columns/:id/type-preview` (`api/src/routes/tables/columns.ts:46-91`, `rows.ts:61`)
- Size: L

### Row page `/tables/:id/rows/:rowId`
- Web: `grid/phone/TableRowScreen.tsx`, `RowField.tsx`, `grid/TableRowSlot.tsx`. The phone's row editor; history entries open rows.
- iOS: `ProjectTablesPage.swift:9` takes `rowID` and never uses it. Android: row segment is dropped (`ProjectsPage.kt:148`). The address is claimed native (`projects.ts:45,54`), so a row link shows the whole table.
- Kind: missing (claimed route, no presenter)
- API: POST `/tables/:id/query` with `where id eq`, POST `/tables/:id/rows`
- Size: M

### Views, filter, sort, columns, summarise, ask a question
- Web: `page/TableBar.tsx`, `page/TableViewsStrip.tsx`, `query/**` (20 filter operators, up to 3 sorts, group-by, hidden columns, Save as view, Ask in plain words), `dialogs/RenameViewDialog.tsx`.
- iOS/Android: none. The only narrowing is a client-side text search over the first 50/100 loaded rows. `?view=` and `?sort=` are allowed by the address table but ignored; a Table card that names a saved view opens all rows (`NativeLiveCards.swift:204`, `CardResources.kt:65`).
- Kind: missing
- API: GET/POST/PATCH/DELETE `/tables/:id/views` (`api/src/routes/tables/views.ts:29-61`), POST `/tables/:id/query` (filters, aggregates), POST `/tables/:id/query-draft` (model-judged, server side)
- Size: L

### Large tables are silently cut
- Web: `grid/useGridRows.ts` reads 200 at a time as you scroll, with a total.
- iOS sends `{limit: 50}` (`ProjectTablesPage.swift:153`), Android `{limit: 100}` (`ProjectDocsAndTables.kt:321`). No cursor, no total, no "more". Only the first 4 (Android) or 6 (iOS) columns are shown.
- Kind: missing
- API: POST `/tables/:id/query` `cursor`, `total`
- Size: S

### Import and export
- Web: `transfer/*` (4-step import, import into a table, skipped rows download, export dialog), `import/TableImportSlot.tsx`, Docs "Import it as a table". Reached from the Tables bar, a table's More menu, a spreadsheet document.
- iOS/Android: none. `/knowledge-base/tables/import` and `/projects/:p/docs/tables/import` are claimed native: iOS draws the table list (`ProjectsPage.swift:70`, `KnowledgeBasePages.swift:30`), Android draws the list for the team address and tries to open a table called `import` for the project address (`ProjectsPage.kt:148`). Any `?into=`/`?document=` import address is refused and goes to the web page.
- Kind: missing and hands-back
- API: POST `/tables/imports/preview`, POST `/tables/imports`, GET `/tables/imports/:id`, POST `/tables/:id/export` (`api/src/routes/tables/transfer.ts:40-85`)
- Size: L

### Recently deleted, restore, delete, table settings
- Web: `list/TablesBinScreen.tsx`, `page/TableDeletedState.tsx`, `dialogs/DeleteTableDialog.tsx`, `TableSettingsDialog.tsx`, `TableAudienceField.tsx` (team or project, widen to team), rename, description.
- iOS: `/knowledge-base/tables/deleted` shows the live list; the project address tries to open table id `deleted` (`KnowledgeBasePages.swift:30`, `ProjectsPage.swift:70`). Android has a bin screen (`ProjectDocsAndTables.kt:327`) but reads `/tables/bin` with `projRows` (items/rows) while the API returns `{deletedTables, tables}`, so it is always empty. No restore, no empty-bin, no delete, rename, description or audience on either.
- Kind: missing (iOS), broken and missing actions (Android)
- API: GET `/tables/bin`, POST `/tables/bin/empty`, PATCH/DELETE `/tables/:id`, POST `/tables/:id/restore` (`api/src/routes/tables/tables.ts:65-117`)
- Size: M

### Table history and live changes
- Web: `history/*`, `query/live/*`. See who and which agent changed what, and flash cells as agents write.
- iOS/Android: none; the table never updates except by pull-to-refresh.
- Kind: missing
- API: GET `/tables/:id/history` (`rows.ts:75`), team-data change events on the activity socket
- Size: M

### Tables switch, limits and first-table states
- Web: `useTablesEnabled.ts` (`features.tables` from `/api/auth/me`), `list/TablesStates.tsx` (database getting ready), `page-state.ts` (table full), `TablesHelpRail.tsx`.
- iOS/Android: the Tables doorway and Table card show regardless of the flag (`KnowledgeBasePages.swift:66`, `ProjectDocsAndTables.kt:95`); creating the first table has no waiting state, a refusal shows one generic failure string. UNSURE: I found no read of `features.tables` in native code.
- Kind: missing
- API: GET `/api/auth/me`, GET `/api/v1/tables` (`database`, `failureCode`, `limits`)
- Size: S

### New table: audience and description
- Web: `dialogs/NewTableDialog.tsx`, `TableIdentityFields.tsx`.
- iOS/Android: name only; `projectId` comes from the address (`ProjectTablesPage.swift:182`, `ProjectDocsAndTables.kt:444`). A person on the Team address cannot make a project table and vice versa.
- Kind: missing
- API: POST `/api/v1/tables`
- Size: S

### Tables inside rich-text documents
- Web: `knowledge/knowledge-table.ts` (Tiptap TableKit in `RichTextEditor.tsx`, `RichTextContent.tsx`).
- iOS: `ProjectDocsPage.swift:195` shows the page body as plain `Text` and edits it as a `TextArea`. Android: `ProjectDocsAndTables.kt:209` similar. Tables in a document cannot be seen as tables. UNSURE: the stored body format (HTML or JSON) was not confirmed; need to open one document with a table in the app.
- Kind: missing
- API: `/api/v1/knowledge/...` page body
- Size: M

### Dashboard widgets render nothing real
- Web: `dashboards/DashboardWidgetCard.tsx`, `WidgetPanels.tsx`, `widget-format.ts`, `WidgetFrame.tsx`.
- iOS: `M/ios/Projects/ProjectDashboardsPage.swift:137-160`. Android: `A/projects/ProjectDashboards.kt:157-175`. Both read `data[value]`, `data[rows]`, `data[text]`, `widget[title]`. The API returns `{widgetId, kind, definition, dataset:{columns,rows}, state, fetchedAt}` (`packages/schemas/src/dashboards.ts:348`) and widgets carry `spec`. The Android message card reads it correctly (`A/cards/CardDisplay.kt:92-110`), the dashboard page does not. So titles fall back to the kind and values show "empty". No stale/error/denied/unsupported states, no freshness mark, no refresh per widget, no table columns, links, tones or number formats.
- Kind: broken (shape mismatch) and missing
- API: GET `/api/v1/integrations/dashboard-widgets/:id/data` (`api/src/routes/dashboards.ts:295`), POST `/dashboard-widgets/:id/refresh` (:320)
- Size: M

### Dashboard charts (timeseries, bar, donut, gauge, scatter, ranked bars, sparkline)
- Web: `WidgetCharts.tsx`, `WidgetAdditionalCharts.tsx`, `WidgetRankedBars.tsx`, `WidgetSparkline.tsx`.
- iOS: none on the dashboard page; the chat "Dashboard widget" card is a WebDoorwayCard (`M/ios/NativeDisplayCards.swift:43`, "Open in web"). Android: dashboard page none; message embed draws only timeseries/bar through `NessieTrendChart` plus raw rows (`CardDisplay.kt:122`).
- Kind: missing, and hands-back on iOS (message embeds)
- API: same projection; embeds via GET `/api/v1/integrations/dashboard-embeds/:embedId`
- Size: L

### Dashboard designer: add widget, edit layout, rename, history, ask the designer
- Web: `pages/project/ProjectDashboardPage.tsx` (Edit/Done, Add widget, History, Rename, Delete, Follow changes, Designer), `AddWidgetPanel.tsx`, `DashboardGrid.tsx`, `useDashboardLayoutAutosave.ts`, `DashboardVersionsPanel.tsx`, `DashboardConversation.tsx`, `ProjectDashboardsTab.tsx` ("Ask the designer").
- iOS/Android: the page can only create a blank dashboard (title), view, refresh and delete (`ProjectDashboardsPage.swift:52,95-103`, `ProjectDashboards.kt:105`). A blank dashboard made on a phone cannot be filled. `/projects/:p/dashboards/:d/designer*` is not claimed, so any link or button to it shows the web page. Delete has no archived-project or permission gating.
- Kind: missing, and hands-back for the designer routes
- API: POST `/dashboards/:id/widgets`, PUT/DELETE `/dashboard-widgets/:id`, PUT `/dashboards/:id/layout`, GET/POST `/dashboards/:id/versions`, POST `/dashboards/:id/conversation`, POST `/dashboards/:id/deltas` (`api/src/routes/dashboards.ts:86-368`)
- Size: L

### Dashboards in conversations (card Open, side panel, scaled preview)
- Web: `DashboardPresentation.tsx`, `ScaledDashboard.tsx`, `DashboardWorkspacePanel.tsx`, `channels/workspace/dashboard-close-target.ts`; router `:channelId/threads/:threadId/dashboards/:dashboardId`.
- iOS: `NativeLiveCards.swift:188` navigates to `<thread>/dashboards/<id>`; Android `CardResources.kt:56` the same. That path is not claimed native, so it opens the web page. No scaled preview either way.
- Kind: hands-back
- API: GET `/api/v1/integrations/dashboards/:id`
- Size: M

### Dashboard realtime and follow-changes
- Web: `providers/DashboardRealtimeProvider.tsx`, `facades/dashboards/subscription.ts`, `useDashboardChanges.ts`.
- iOS/Android: one read on open. No `dashboard.updated` subscription, so an agent's edits do not appear.
- Kind: missing
- API: activity socket `/api/v1/messaging/activity` scope for dashboard ids
- Size: M

### Project Overview: live dashboard tiles and Latest documents
- Web: `projects/DashboardPreviewTile.tsx`, `project-dashboard-data.ts`, `ProjectDashboard.tsx`.
- iOS: `ProjectOverviewPage.swift:79` lists dashboard names. Android `ProjectOverviewAndBoard.kt:26` same. No scaled preview, no Latest documents column.
- Kind: missing
- API: GET `/api/v1/integrations/dashboards`, widget data
- Size: M

### Workflow designer (canvas native, controller page-fed)
- Web: `workflow-designer/*`, `pages/workflow-designer/*`, `lib/workflow-designer/*`.
- iOS: `NessieWorkflowCanvas` in `M/ios/AdminWorkflowCanvas.swift:36` gets nodes, links, labels and flags from `AdminSnapshot` and sends `select/link/move/connect/center` back (`NativeAdminPage.swift:290`). Android: `A/admin/AdminWorkflowCanvas.kt:8`, `NativeAdminPage.kt:193`. The page that answers is `admin/src/pages/admin/native-admin/WorkflowDesigner.tsx` (reuses `useWorkflowDesignerState`, `useWorkflowGraphIo`, `useWorkflowGraphEdits`, `useWorkflowTestRun`). Confirmed page-fed: save, load, validate, test run, add step, inspector, classifier, v2 revisions, grants, binding, ticket plans and drafts (localStorage) all run in the hidden page. No Swift/Kotlin code calls `/api/v1/workflows` for these.
- Kind: page-fed
- API: `/api/v1/workflows` templates, installations, runs, step samples (`admin/src/facades/workflows/hooks.ts`)
- Size: L
- Also missing in the page path: per-role model plan (`WorkflowRolePlan.tsx`) UNSURE.

### Automations workflows, installations, runs, tools registry
- Web: `workflows/*`, `workflow-tools/*`; `/admin/automations?tab=workflows`, `/admin/advanced/tools`.
- iOS/Android: `NativeAdminPage` draws published JSON (native-admin `Workflows.tsx`, `WorkflowRun.tsx`, `Tools.tsx`, `ToolDetail.tsx`). Retry on a chat WorkflowRun card is independent (`NativeWorkflowRunCard.swift:46`, `POST /api/v1/workflows/workflow-runs/:id/retry`) but its View run opens a page-fed address.
- Kind: page-fed
- API: `/api/v1/workflows/*`, `/api/v1/integrations/tool-registry` hooks in `facades/tool-grants`
- Size: L

### Workflow preview card has no diagram
- Web: `workflows/WorkflowTemplatePreviewCanvas.tsx`, `channels/WorkflowPreviewCard.tsx`.
- iOS: `NativeLiveCards.swift:224`, Android `CardResources.kt:72`: name and an Open link to the workflows list (not the template).
- Kind: missing
- API: GET `/api/v1/workflows/:id`
- Size: M

### Other lists drawn from the page (same mechanism)
- Agents, triggers and deliveries, security sessions, secrets, paired programs, statuses, appearance sections, computers home (`AgentsTable.tsx`, `TriggersTable.tsx`, `TriggerDeliveryTable.tsx`, `ActiveSessionsTable.tsx`, `SecretMetadataTable.tsx`, `PairedAgentsTable.tsx`, `StatusesTable.tsx`, `SortableSettingsList.tsx`, `ComputersTable.tsx`): all are native-admin pages; they break with the WebView. Another auditor owns the screens; they are listed here because their table components are in my file list.
- Kind: page-fed
- Size: L (as one program with the Admin shell work)

### Project Settings > Computers section
- Web: `executors/home/ComputersTable.tsx` via `ProjectComputersSection.tsx`.
- iOS/Android: `projects.ts:99` and `ProjectsRoute.swift:205` accept `?section=computers|verification|sources` but both settings screens draw only General/People/Boards/Fields (`ProjectSettingsPage.swift:45`, `ProjectSettings.kt:68`), so the address opens General.
- Kind: hands-back (accepted, not drawn)
- Size: S

## Checked and complete (INDEPENDENT on both)
- Clients dashboard: lifecycle, inbox queue, team members with presence, conversations trend, merge suggestions (`ClientsWorkDashboard.swift:58-119`, `ClientWorkPage.kt:135-232`).
- Newsletter campaigns, recipients, signup forms and signups with resend; outreach batches, recipients and template wording (rows 12-18 in the TSV).
- Dev: machines list, machine monitor with subscriptions, work list and ticket sessions, deep test, security project and findings, model preferences (rows 45-60 in the TSV). UNSURE items are named in the notes there (monitor layout switch, model reorder).
- Chat Table card: name, row count and doorway (`NativeLiveCards.swift:196`, `CardResources.kt:65`), except it ignores the saved view.
- Project dashboards list, create blank, view, delete, open-from-overview (API calls are made by Swift/Kotlin directly).
