# Site Agent app audit: Knowledge and Projects

This inventory covers Knowledge and document editing, workbooks, the project
directory and project surfaces. It maps route identity to the UI owner that
Help/Chat can operate. Route declarations establish only that a page can be
identified; they do not establish that an action was performed or saved.

## Route and owner inventory

| Surface | Declared route family | Current-page owner and available actions |
| --- | --- | --- |
| Knowledge Finder | `/knowledge-base`, `/latest`, `/shared-with-me`, `/agents`, `/agents/:agentId`, `/spaces/:spaceId`, item paths and `/views/:productView` | Shared DOM driver reads visible controls and activates their rendered actions. Finder rows declare double-click, context-menu and selection gestures only where those owners exist. Root, agent and space folders use the same Finder and selection state owner. |
| Document detail and editing | Finder item paths and `/projects/:projectId/docs/spaces/:spaceId/items/*` | Shared `RichTextEditor` registers `page_fill` through its edit callback. Existing page form, autosave editor, publish/save, move, comments and dialogs remain the action owners. Draft fill is not a saved-page receipt. |
| Standalone document window | `/documents/:spaceId/:pageId` | The document page reuses the document UI, but the route is deliberately outside `AdminShellLayout`; it does not mount `SiteAgentHostProvider`. This window currently lacks Help/Chat and is a shared-provider integration gap. |
| Workbook | Knowledge document containing a spreadsheet | `WorkbookHost` registers bounded inspect/select/write/format tools against the mounted workbook model and its journal. Editing permission, visible viewport, visible sheet/cells, pending cell editor, observation freshness and cell versions are checked. Local application is explicitly not persistence proof. |
| Projects directory | `/projects/directory` | Shared DOM driver covers the visible directory controls and row actions; access is limited to the page’s rendered/project-entitled data. The route itself is in the authenticated route template allowlist. |
| Project sections and settings | `/projects/:projectId`, `/board`, `/backlog`, `/insights`, `/docs`, `/settings`, plus board settings | Standard visible forms, buttons, tabs and dialogs use the shared DOM driver. Project Docs reuses the Knowledge Finder. No project-specific semantic tool is registered outside the Kanban owner. |
| Kanban and tickets | `/projects/:projectId/board`; ticket create/detail are board-owned dialogs | `useKanbanSiteAgent` inspects currently visible ticket cards, columns and epic groups, then moves inspected items through the normal board drop owner. Ticket creation/editing and column/type/label controls remain their rendered form and mutation owners. Board visibility and read-only state gate the semantic tool. |

## Focused action cases for the live/rendered evaluation

Use synthetic records owned by the fixture team, and capture the rendered page
before and after the action at the same viewport. A tool result or locally
applied draft is not enough to claim server persistence.

1. In Knowledge Finder, open a visible document, edit its body through the
   shared editor, leave the editor, and verify the normal saved state. Include
   one create or rename action from a visible Finder menu and verify the
   resulting row.
2. In a project Docs tab, repeat the visible-document edit using that same
   Finder/editor implementation, then verify the page remains scoped to the
   selected project/team.
3. In a workbook, inspect a visible range, select a visible sheet/range, write
   a synthetic value and format it; verify through the workbook UI and after
   its normal save lifecycle. Include a read-only case and a pending in-cell
   edit refusal.
4. On a project board, inspect visible tickets and columns, move a synthetic
   ticket to a visible column, then verify its persisted column through the
   board UI. Include an expanded epic group or ordering action if that is the
   most meaningful available board action.
5. In project settings, change a synthetic project setting through the visible
   control and verify the saved value after returning to the project. In the
   directory, open a visible project row and return using the normal Back
   action.
6. Open a document in its standalone window and verify whether Help/Chat is
   reachable. Current source shows it is not: the document window is outside
   the authenticated shell provider boundary, so this case needs the shared
   provider route integration before it can pass.

## Evidence boundary

The code review confirms registered Knowledge rich-text and workbook owners,
the Kanban semantic owner, and the generic visible-DOM pathway used by the
remaining standard controls. It does not establish that a live model can
discover, choose or successfully complete those actions. The standalone
document-window absence is directly explained by `admin/src/router.tsx` and
`admin/src/navigation/surfaces.ts`; root owns the shared provider and route
integration. No UI, translation or shared SDK/provider code was changed in
this tranche.
