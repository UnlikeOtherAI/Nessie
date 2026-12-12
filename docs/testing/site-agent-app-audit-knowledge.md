# Site Agent app audit: Knowledge and Projects

Executed results and screenshots are recorded in the
[21 October verification report](../reviews/2026-10-21-site-agent-app.md).

This inventory covers Knowledge and document editing, workbooks, the project
directory and project surfaces. It maps route identity to the UI owner that
Help/Chat can operate. Route declarations establish only that a page can be
identified; they do not establish that an action was performed or saved.

## Route and owner inventory

| Surface | Declared route family | Current-page owner and available actions |
| --- | --- | --- |
| Knowledge Finder | `/knowledge-base`, `/latest`, `/shared-with-me`, `/agents`, `/agents/:agentId`, `/spaces/:spaceId`, item paths and `/views/:productView` | Shared DOM driver reads visible controls and activates their rendered actions. Finder rows declare double-click, context-menu and selection gestures only where those owners exist. Root, agent and space folders use the same Finder and selection state owner. |
| Document detail and editing | Finder item paths and `/projects/:projectId/docs/spaces/:spaceId/items/*` | Shared `RichTextEditor` registers `page_fill` through its edit callback. Existing page form, autosave editor, publish/save, move, comments and dialogs remain the action owners. The version-history modal exposes the same Help/Chat drawer action in its header so the modal focus trap does not hide the doorway. Draft fill is not a saved-page receipt. |
| Standalone document window | `/documents/:spaceId/:pageId` | The shared document pane owns a screen-role `ScreenHeader` so Help/Chat is available on the rendered route. Embedded project Docs keep the panel role. This window suppresses section and route-level navigation; an editor stage retains its own Back action. |
| Workbook | Knowledge document containing a spreadsheet | `WorkbookHost` registers bounded inspect/select/write/format tools against the mounted workbook model and its journal. Editing permission, visible viewport, visible sheet/cells, pending cell editor, observation freshness and cell versions are checked. Local application is explicitly not persistence proof. |
| Projects directory | `/projects/directory` | Shared DOM driver covers the visible directory controls and row actions; access is limited to the page’s rendered/project-entitled data. The route itself is in the authenticated route template allowlist. |
| Project sections and settings | `/projects/:projectId`, `/board`, `/backlog`, `/insights`, `/docs`, `/settings`, plus board settings | Standard visible forms, buttons, tabs and dialogs use the shared DOM driver. Project Docs reuses the Knowledge Finder. No project-specific semantic tool is registered outside the Kanban owner. |
| Kanban and tickets | `/projects/:projectId/board`; ticket create/detail are board-owned dialogs | `useKanbanSiteAgent` inspects currently visible ticket cards, columns and epic groups, then moves inspected items through the normal board drop owner. Ticket creation/editing and column/type/label controls remain their rendered form and mutation owners. Board visibility and read-only state gate the semantic tool. |

## Rendered proof and remaining live cases

`admin/e2e/project-docs/` now renders the real project Docs tab, Knowledge Finder,
RichTextEditor, navigation layers and the shared page-tools owner over an
isolated API fixture. Its journey checks observed-control coverage against an
independent visible-DOM inventory in the initial screen, New menu, new-document
editor and saved-document detail. It invokes the actual `page_click` and
`page_fill` refs to open New → Document, fill title and body, save as draft, and
read the created page back through the fixture facade. It then opens Edit,
changes the body through its live editor ref, waits for the normal autosave,
leaves the editor through Done, and verifies the version-seal callback and
updated facade readback. The fixture checks all three Finder views at 1280 px
and 390 px, along with pending, error/retry and read-only states. The first
allocated browser run exposed a coverage mismatch on the New menu; the runner
now records the observed control set and independent visible-DOM inventory on
failure so the owner can be fixed without weakening the check. Every mutating
field fill gets a fresh inspection and independent coverage check, then
dispatches one field; an edit may retire other refs from the same page. The
evidence is synthetic and local.

The shared `RichTextEditor` Site Agent fill contract is Markdown. Marked's
token tree scopes checkbox conversion to task-list checkbox tokens and HTML
escaping to HTML-token source ranges; fenced and indented code bytes are left
untouched. Tiptap parses the resulting Markdown into its document model, so
task state remains visible as checked or unchecked glyphs inside real list
items, while raw tags remain literal text. The rendered tests compare fenced
code text including its line breaks and check normal create mutation and facade
readback. The editor fixture mirrors its HTML state in a private textarea so
single-line input sanitization cannot strip the line breaks being checked. This
does not establish live model discovery or persistence.

Use synthetic records owned by the fixture team, and capture the rendered page
before and after the action at the same viewport. A tool result or locally
applied draft is not enough to claim server persistence. Remaining live cases:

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
6. Open a document in its standalone window and verify Help/Chat is reachable
   through the shared route/provider owner.

## Evidence boundary

The source audit confirms the Knowledge rich-text and workbook owners, the
Kanban semantic owner, and the generic visible-DOM pathway used by the remaining
standard controls. The fixture journey provides a real rendered and mutation
callback proof for project Docs; its execution receipt is in the report above.
Neither source review nor this
controlled fixture establishes that a live model can discover, choose or
successfully complete those actions, or that a production write persisted.
