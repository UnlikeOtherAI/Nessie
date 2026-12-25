# Docs: the specialist kinds in the apps

Every kind of document opens in the apps without a web engine. This records how each is drawn, and what a browser
still does that the apps do not.

## Spreadsheets

Read and edited in `DocsSheetScreen` on both platforms, on `NessieSheetGrid` and `NessieFormulaLine`. The server
calculates, so no engine was added to the apps. The contract and what is still missing beside the browser are in
[spreadsheets](../../standards/spreadsheets.md#a-client-without-an-engine-sends-typed-changes).

## Wireframes and HTML files

Both are read by the app's JavaScript (`mobile/src/core/services/drawing/`), which holds the wireframe engine and
answers with a drawn document. `NessieDrawnPage` draws it. Nothing in such a page is run.

- A website or a wireframe starts from what it is for. The designer is asked as the page is made, and the page is drawn
  while it is being written ([design studio](../../standards/design-studio.md#platforms)).
- A wireframe can be tried, restyled (Cards or Lines), shared, commented on and changed with the designer.
- An HTML file shows its page and its code. The code can be edited, and the designer can change the file.
- "Edit with agent" opens the person's private conversation with the designer. Messages sent there carry the document
  (`wireframeContext`) and take no files, because the server refuses them. The same conversation opened from the
  channel list is an ordinary one, as on the web.
- Radial and conic gradients are simplified. Text does not flow around a float, and boxes do not scroll inside the
  page. A wireframe has no separate full-screen view. An HTML file has no side-by-side view, no phone width and no
  find in its code.

## SVG and diagrams

Team diagrams, workflow previews and Mermaid flowcharts are drawn. Other Mermaid kinds stay as their source. SVG
filters, masks, patterns and text on a path are not drawn, and the screen says so.

## Restoring a deleted page

Nothing to build. The web offers no trash, undo or restore for a deleted page: the only
restore in `admin/src` is restoring an older version of a page that still exists
(`POST /knowledge/pages/:id/versions/:versionId/restore`). The API has no route that
brings a deleted page back, and `DELETE` removes its stored files. The apps match this.

## Public link changes and the API's Origin check

No change needed. The apps send `Origin` = the API endpoint on every non-GET. A production preflight
(`OPTIONS https://api.nessie.works/api/v1/knowledge/spaces` with that Origin) answered 204 with
`access-control-allow-origin`; a foreign origin got 401 without it. Production admits the API host through
`NESSIE_TEAM_HOST_BASE_DOMAIN=nessie.works`; a self-hosted install uses its admin origin, which the apps send.

## Web controls with no native counterpart

Checked file by file under `admin/src/pages` and `admin/src/components/features/knowledge`. Every row names what
blocks it: a missing component, a missing API, or a surface that does not exist on a phone or tablet.

| Web | What blocks it |
| --- | --- |
| Attachment list/grid switch (`AttachmentsDrawer.tsx`) | Missing component: a tile grid for files. |
| List view with sortable column headers, on a tablet (`finder/FinderListView.tsx`). Sorting itself is in the Sort sheet. | Missing component: a table with column headers that sort and columns that drop by width. |
| Column and tree views, on a tablet (`finder/Finder*Column.tsx`, `FinderTree*.tsx`) | Missing components: a multi-column browser and an expandable tree. |
| Long-press menu on a row, Android only (iOS has it) | Missing component: `NessieListRow` takes no long-press menu and the menu popover is internal. The same actions are behind Select and the folder's More. |
| Item count strip and docked transfer tray, on a tablet (`finder/FinderStatusBar.tsx`, `TransferProgressRow.tsx`) | Missing component: a status strip. Moves and copies are followed in their sheet and uploads in their list. |
| Arrow keys and type-ahead between rows (`finder/useFinderKeyboard.ts`) | Missing component: `NessieListRow` has no focus to move. The system's full keyboard access moves focus. |
| Rename by F2, iPad only (Android has it) | Missing API: SwiftUI names no F2 key. Rename is in the row's menu. |
| A document in its own window (`pages/DocumentWindowPage.tsx`) | Surface that does not exist: a second desktop window. |
| Public shared-document viewer (`pages/SharedDocumentPage.tsx`) | Surface that does not exist in the app: it is for people without it, and opens in the browser. |

Already native, so no row: link settings and the list of shared links are under Admin › Security › Document
sharing (`native-admin/SecuritySharing.tsx`). The web's Documents finder has no cut, copy or paste of files.
