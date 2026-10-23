# Surface ownership audit

Source audit at `c004348f`, 23 October 2026. This records source ownership,
not a claim that every route or state has been exercised in a browser.
Product consolidation is recorded below; visual verification status is stated explicitly.

## Catalog

Imports below are relative to `admin/src/components`; callers use their own
relative path. Feature components compose these owners rather than replacing
navigation or overlay mechanics.

| Family | Canonical import | Variants and states | Usage and exceptions |
| --- | --- | --- | --- |
| Record tables | `shared/DataTable` | Sorting, loading skeletons, empty content, fixed/auto layout, responsive hidden columns, phone stacking, row opening, explicit inline disclosure | Agent, computer, contact, newsletter and trigger tables. Semantic document tables remain content. |
| Table viewport | `shared/ExpandableTable` | Inline horizontal viewport and expanded dialog | Owns expansion around DataTable and dashboard tables. |
| Record lists | `shared/RowList` (`RowList`, `Row`) | Static/link/button rows; selected/disabled; Finder pill, grid, drag/drop and listbox states | Non-tabular records. Finder selection is a deliberate interaction variant, not a second generic list. |
| Object cards | `shared/Card` | Row/section spacing, default/attention tone, div/article/aside/section semantics; development nesting guard | `.admin-card` owns visual styling. Raw use alone does not prove duplicate styling; Card adds nesting context that child lists read. |
| Page sections | `shared/PageBody` (`Section`) | Heading, description, actions, content | A heading group does not require an object frame. |
| Facts and metrics | `shared/KeyValueList`, `shared/StatTile` | Key/value grid or rows; metrics inside/outside cards | Both respect Card context. Domain-specific metric meaning remains with the feature. |
| Page geometry | `shared/PageBody` (`PageBody`, `PageFooter`), `shared/SettingsPanel` | Scroll body, pinned footer; hosted settings tab | Pagination belongs in PageFooter; shared gutters belong to the frame. |
| Screen bars | `shared/ScreenHeader`, `shared/ResponsivePageHeader` | Back, identity/title, actions, responsive overflow; body metadata | Screen-bar descriptor is shared with native renderers. No proposed native change. |
| List controls | `shared/ListToolbar`, `shared/PaginationFooter` | Search/filter/count, page navigation | Controls agent owns individual input/button treatments. |
| Sidebar navigation | `shared/sidebar-menu` | Sections, rows, children, selection, collapse, reorder | Feature supplies model/controller; shared owner renders and animates. |
| Column navigation | `shared/column-browser` | Selected column item, scrolling columns | Finder uses Row variants rather than a competing generic record renderer. |
| Route navigation | `navigation/useOpenRoute`, `navigation/useRedirect` | Person actions versus automatic redirects | Registry and navigation ledger own route/Back behavior; wrappers must preserve them. |
| Modal dialogs | `shared/Dialog`, `shared/ConfirmDialog` | Open/close, initial focus, blocked dismissal, mobile geometry | Dialog composes overlay owner for focus, Escape, Back and restoration. Domain forms remain feature-owned. |
| Overlay mechanics | `overlays/useOverlay`, `OverlayPortal`, `OverlayCard`, `CardViewport` | Modal ownership/layers, viewport and lifecycle | Popover, ContextMenu and Sheet are distinct interaction surfaces sharing mechanics. |
| Side content | `shared/SidePanel`, `shared/SidePanelShell`, `shared/WorkspaceDrawer` | Persistent side panel versus shell/drawer | SidePanel explicitly is not modal and does not trap focus; do not merge it with Dialog. |
| Help/chat | `shared/HelpRail`, SiteAgent shared rail/surface components | Wide pushing rail, narrow overlay; Help/Chat or Chat-only | Shared header owns doorway. Embedded host/session policy is outside this consolidation. |
| Complex content | `shared/AttachmentViewer`, `PdfPreview`, `TextFilePreview`, `TeamDiagram`, `markdown-editor/MarkdownEditor` | Content type, reading/editing, attachment loading/error | Message/document data and authorization remain feature-owned. Renderer differences require semantic review. |

## Evidence and decisions

- `shared/DataTable.tsx:194` owns the ordinary HTML record table. The remaining
  authored table found by searching all admin TSX was
  `features/dashboards/WidgetPanels.tsx:134`. It uses sticky headings and
  compact 12px content with 6px vertical padding. DataTable uses 14px cells
  with 12px padding. Consolidation would require an explicit density contract;
  the implemented embedded presentation preserves that contract.
- `features/deep-water/ResearchReportReader.tsx:81` and
  `features/channels/MessageMarkdown.tsx:163` render Markdown tables. Their
  content semantics justify separate table markup.
- `shared/Card.tsx:8` provides context; `RowList.tsx:54` reads it to suppress
  nested frames. Raw `.admin-card` shells do not provide that behavior.
  This is the architectural benefit of adopting Card when a shell contains
  shared record/fact children; changing a shell solely to increase usage
  counts has no demonstrated value.
- Raw shells occur at `pages/OpsHealthPage.tsx:88,111,131,138`,
  `pages/project/ProjectInsightsTab.tsx:93,99`,
  `features/channels/panels/ChannelFilesPanel.tsx:22,58`,
  `ChannelAgentPanel.tsx:60`, `ChannelPersonalAssistantPresences.tsx:50`, and
  `features/browser-cloud/{AgentBrowserPanel.tsx:62,CloudBrowserPanel.tsx:102,MyBrowserLoginsPanel.tsx:23}`.
  These are candidates for contextual-frame review, not confirmed defects.
- ChannelFilesPanel nests three bordered facts inside a framed aside
  (`:61` onward). That conflicts with the documented no-box-inside-box rule,
  The scope aside now uses Card and KeyValueList, removing nested frames while
  keeping both facts and explanatory text. This deliberate visual correction
  requires matched actual-screen evidence.
- `features/channels/panels/ChannelAgentsPanel.tsx:28` is an interactive
  card; `features/executors/home/DownloadTiles.tsx:31` changes padding by
  density; Todo cards use clipped overflow. Card currently accepts only
  div/article/aside/section and fixed spacing. Preserve these variants until their
  behavior can be represented without incidental redesign.
- `shared/SettingsPanel.tsx:101` forwards header metadata slots. The UI
  skill describes those slots as forbidden while the shared header supports
  migration. Inspect final ScreenHeader placement before calling this a
  rendering defect; do not remove metadata from consumers mechanically.

## Surface-group coverage and boundaries

The source search covers admin TSX across Admin/settings (people, computers,
agents, security, usage/billing, apps, models, advanced), Projects (dashboard,
backlog, insights, settings), Clients (mail, CRM, newsletters, forms), Channels
and conversations, Documents/Finder/editors, agent store and workflow tools.
The catalog describes the generic owners these feature groups compose;
feature names alone are not evidence of duplication. Route and entitlement
completeness belongs to the companion app map, not this source search.

Public web has a marketing layout and different information density. No
admin-wrapper migration is proposed there. Desktop/mobile embed hosted admin
and share screen-bar contracts; native wrapper work is not justified by this
audit. Native builds and release actions are out of scope.

## Proposed implementation and screenshot gate

Raw card candidates remain only candidates: contextual framing must have an
observable benefit before consolidation. The table consolidation below owns
the compact variant through DataTable. Channel Files is reachable through
ChannelTabBar and ConversationDetails; its facts now use KeyValueList inside
Card. Baseline/final browser verification remains pending.

Before any product edit, capture actual base and final routes at 1280px and
390px, same theme and fixture data. Required candidate coverage:

| Group | Journey and materially different states | Existing starting point |
| --- | --- | --- |
| Channel Files | Channel/conversation entry → Files; channel and private-assistant scope; narrow stacked layout | Actual channel route; inspect reachability before adding fixtures |
| Browser cards | Settings browser home → personal/team sessions → saved logins; empty/loading/connected/error and logins visible | `admin/e2e/browser-cloud/run.mjs`, browser-cloud-validation fixture |
| Agent/channel panels | Open conversation → agent panel; available/unavailable and personal assistant presence | `admin/e2e/channel-agent-controls/run.mjs` |
| Embedded tables | Project dashboard, channel workspace, message and Documents reader → table → expand dialog; empty/limited rows and overflow | `admin/e2e/dashboard-designer/run.mjs` |
| Ops health (candidate) | Authorized Admin entry → health; populated/empty/problem groups | Actual authorized route; no coverage asserted |

Screenshots must show complete changed journeys and states directly in the
final PR description. Primitive demos are insufficient. Read the testing
standard and focused gates before running focused checks. No heavy process,
dev server, test suite, or build was started for this audit.

## Implemented table ownership

`DataTable` now accepts `presentation="embedded"` for a compact table inside a
bounded content surface. It retains the dashboard's sticky headings, existing
spacing, truncation and row separators. Column `title(row)` supplies the full
formatted value; `viewportClassName` supplies owning flex geometry. Ordinary
record presentation remains the default. TableWidgetView delegates columns,
rows and expansion to this owner while retaining dataset sorting, formatting,
row limits and the extra-row notice. Browser verification is pending.

## Raw-shell decisions

These shells already use the canonical `.admin-card` styling. Inspection found
no shared framed children relying on Card context in the following cases, so
wrapping them would add no behavioral ownership and is deliberately omitted.

| Candidate | Decision and inspected content |
| --- | --- |
| OpsHealthPage dead jobs, messages and limiter buckets | Keep token-backed shells. Children are topic/attempt text, diagnostic preformatted error text and Pills; metrics use sibling StatTiles outside these shells. No nested record/fact renderer reads their context. |
| ProjectInsightsTab velocity and burndown | Keep chart containers. Children are inline SVG chart functions, a legend or empty text; these are bounded chart surfaces, not duplicate record-list implementations. |
| ChannelAgentPanel identity section | Keep token-backed shell. Children are identity, actions and descriptive text. AgentAvailableTools is explicitly a sibling unframed section because its tool cards must not nest. |
| ChannelPersonalAssistantPresences | Keep shared domain roster. It already composes CurrentPersonalAssistantRow from channel-members and add/remove controls; those rows use shared domain row styling, not Card-context frames. It is reused in Agent and Agents panels. |
| AgentBrowserPanel | Keep one domain state panel. Children are loading/error/empty text, session facts, plain login list, actions and portalled dialogs. No nested generic framed child needs context. The legacy-login danger notice conveys an error state rather than defining another object-card style. |
| CloudBrowserPanel | Keep one browser-connection state panel inside unframed Section. It owns connect/disconnect states and separates controls with rules; no nested shared framed child is present. |
| MyBrowserLoginsPanel | Keep shell. Its plain list aligns service/session/date with bottom rules; no nested generic frame or divergent card token is present. Merging the list with agent-scoped logins would require changing distinct columns and scope, without demonstrated benefit. |
| ChannelFilesPanel scope | Consolidate. The previous three framed boxes represented only two facts and an explanation. Card supplies context to the reused semantic KeyValueList, which now renders dividers without another frame; the explanation remains plain text. |
